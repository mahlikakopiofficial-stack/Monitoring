/* Collects per-minute order flow and book walls, so any timeframe can be built from it.
   Everything recorded is saved in this browser, per market, so it is still there after a refresh. */
const FlowData = (() => {
  let d, key = null, queue = null, dirty = false, saving = false, db = null;
  const reset = () => {
    key = queue = null; dirty = saving = false;
    d = { minutes: new Map(), secs: new Map(), version: 0, big: [], liqs: [], fine: 0, since: null, gaps: [], gapFrom: null, firstLive: null, restEnd: 0,
      last: 0, savedEnd: 0, joint: null, filled: false };
  };

  const request = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const table = async mode => {
    if (!db) {
      const open = indexedDB.open('monitor', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('flow');
      db = await request(open);
    }
    return db.transaction('flow', mode).objectStore('flow');
  };
  // run now, or after the saved record has been read
  const later = f => queue ? queue.push(f) : f();
  function merge(s) {
    Object.assign(d, { minutes: s.minutes, big: s.big, fine: s.fine, since: s.since, gaps: s.gaps, last: s.last, savedEnd: s.last });
    d.liqs.push(...s.liqs);                     // same array the page already holds, newest first
    d.secs = s.secs || new Map(); d.version++;
  }
  function open(market) {
    const mine = d;
    key = market; queue = [];
    let timer;
    const slow = new Promise((ok, no) => timer = setTimeout(no, 15000));
    return Promise.race([table('readonly').then(t => request(t.get(market))), slow])
      .then(s => { if (mine !== d) return; if (s) merge(s); saving = true; })
      .catch(() => { if (mine === d) key = null; })      // unreadable: never overwrite what is stored
      .finally(() => { clearTimeout(timer); if (mine !== d) return; const q = queue; queue = null; q.forEach(f => f()); });
  }
  function save() {
    if (!key || queue || !dirty) return;
    const mine = d, market = key;
    const record = { minutes: d.minutes, secs: d.secs, big: d.big, liqs: d.liqs, fine: d.fine, since: d.since, gaps: d.gaps, last: d.last };
    dirty = false;
    const failed = () => { if (mine === d) { saving = false; dirty = true; } };
    const write = t => { const r = t.put(record, market); r.transaction.oncomplete = () => { if (mine === d) saving = true; }; r.transaction.onabort = failed; };
    // write at once when the database is already open, so it also works while the page is closing
    try { if (db) write(db.transaction('flow', 'readwrite').objectStore('flow')); else table('readwrite').then(write).catch(failed); }
    catch { failed(); }
  }

  const bucket = t => {
    const k = Math.floor(t / 60000);
    let m = d.minutes.get(k);
    if (!m) {
      d.minutes.set(k, m = { cells: new Map(), bid: null, ask: null });
      if (d.minutes.size > 1440) d.minutes.delete(Math.min(...d.minutes.keys()));
    }
    return m;
  };
  // one-second candles built from trades, because Bybit has none below 1 minute
  function second(x, usd) {
    const t = Math.floor(x.t / 1000) * 1000;
    let s = d.secs.get(t);
    if (!s) {
      d.secs.set(t, s = { t, o: x.p, h: x.p, l: x.p, c: x.p, v: 0, q: 0, first: x.t, final: x.t, cells: new Map() });
      // keep at least the last hour; trimmed in one go so the chart only reloads now and then
      if (d.secs.size > 7200) { d.secs = new Map([...d.secs].sort((a, b) => a[0] - b[0]).slice(-3600)); d.version++; }
    }
    if (x.t < s.first) { s.first = x.t; s.o = x.p; }
    if (x.t >= s.final) { s.final = x.t; s.c = x.p; }
    s.h = Math.max(s.h, x.p); s.l = Math.min(s.l, x.p); s.v += x.v; s.q += usd;
    Calc.addCell(s.cells, x.p, d.fine, usd, x.buy);
  }
  function add(list) {                          // list: {t, p, v, buy, block}
    const orders = new Map();
    if (list.length) dirty = true;
    for (const x of list) {
      if (!d.fine) d.fine = Calc.niceStep(x.p * 0.00002);
      if (d.since == null || x.t < d.since) d.since = x.t;
      if (x.t > d.last) d.last = x.t;
      const usd = x.p * x.v;
      Calc.addCell(bucket(x.t).cells, x.p, d.fine, usd, x.buy);
      if (!x.block) second(x, usd);             // block trades are agreed privately, away from the market price
      // fills with the same time and side are one market order sweeping the book
      const key = x.t + (x.buy ? 'b' : 's') + (x.block ? 'x' : ''), o = orders.get(key) || { t: x.t, buy: x.buy, block: !!x.block, usd: 0, qty: 0 };
      o.usd += usd; o.qty += x.v; orders.set(key, o);
    }
    for (const o of orders.values()) if (o.usd >= 1000) d.big.push({ t: o.t, p: o.usd / o.qty, usd: o.usd, buy: o.buy, block: o.block });
    if (d.big.length > 40000) trim();
  }
  // make room by forgetting the smallest orders first, so $50k and larger stay on the chart
  function trim() {
    for (const floor of [1e4, 5e4]) {
      let drop = d.big.length - 30000;
      if (drop > 0) d.big = d.big.filter(o => !(drop > 0 && o.usd < floor && !o.block && drop--));
    }
    if (d.big.length > 30000) d.big.splice(0, d.big.length - 30000);
  }
  return {
    reset, open, save,
    live: list => later(() => {
      list = list.filter(x => x.t > d.savedEnd);     // already recorded before the refresh
      if (!list.length) return;
      if (d.gapFrom != null) { d.gaps.push([d.gapFrom, list[0].t]); d.gapFrom = null; }
      // time the page was not open, unless the recent trades turn out to cover it
      if (d.savedEnd && !d.filled && !d.joint) d.gaps.push(d.joint = [d.savedEnd, list[0].t]);
      if (d.firstLive == null) d.firstLive = list[0].t;
      add(list.filter(x => x.t > d.restEnd));
    }),
    // recent trades from the REST API fill the minutes just before the page opened
    backfill: list => later(() => {
      if (d.filled || !list.length) return;
      d.filled = true;
      if (d.savedEnd) {
        if (list[0].t <= d.savedEnd) { if (d.joint) d.gaps.splice(d.gaps.indexOf(d.joint), 1); }
        else if (d.joint) d.joint[1] = Math.min(d.joint[1], list[0].t);
        else d.gaps.push([d.savedEnd, list[0].t]);
      }
      const older = list.filter(x => x.t > d.savedEnd && (d.firstLive == null || x.t < d.firstLive));
      if (d.firstLive == null && older.length) d.restEnd = older.at(-1).t;
      add(older);
      d.version++;
    }),
    gap() { if (d.since != null && d.gapFrom == null) d.gapFrom = Date.now(); },
    wall: (side, price, usd) => later(() => {
      const m = bucket(Date.now());
      if (!m[side] || usd > m[side].usd) { m[side] = { p: price, usd }; dirty = true; }
    }),
    liq(x) { d.liqs.unshift(x); d.liqs.length = Math.min(d.liqs.length, 500); dirty = true; },
    get liqs() { return d.liqs; },
    get saving() { return saving; },
    seconds: () => [...d.secs.values()].sort((a, b) => a.t - b.t),
    second(t) {
      const s = d.secs.get(t);
      if (!s) return null;
      let buy = 0, sell = 0;
      for (const [a, b] of s.cells.values()) { sell += a; buy += b; }
      return { cells: s.cells, buy, sell, delta: buy - sell, bid: null, ask: null, partial: false };
    },
    get version() { return d.version; },
    candle(t0, t1) { return Calc.candleFlow(d, t0, Math.min(t1, Date.now() + 60000)); },
    get big() { return d.big; },
    get fine() { return d.fine; }
  };
})();
FlowData.reset();
setInterval(FlowData.save, 3000);
addEventListener('pagehide', FlowData.save);
document.addEventListener('visibilitychange', () => { if (document.hidden) FlowData.save(); });
navigator.storage?.persist?.().catch(() => {});
