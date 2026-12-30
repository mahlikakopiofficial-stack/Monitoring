/* Collects per-minute order flow and book walls, so any timeframe can be built from it. */
const FlowData = (() => {
  let d;
  const reset = () => d = { minutes: new Map(), big: [], fine: 0, since: null, gaps: [], gapFrom: null, firstLive: null, restEnd: 0 };
  const bucket = t => {
    const k = Math.floor(t / 60000);
    let m = d.minutes.get(k);
    if (!m) {
      d.minutes.set(k, m = { cells: new Map(), bid: null, ask: null });
      if (d.minutes.size > 1440) d.minutes.delete(Math.min(...d.minutes.keys()));
    }
    return m;
  };
  function add(list) {                          // list: {t, p, v, buy}
    const orders = new Map();
    for (const x of list) {
      if (!d.fine) d.fine = Calc.niceStep(x.p * 0.00002);
      if (d.since == null || x.t < d.since) d.since = x.t;
      const usd = x.p * x.v;
      Calc.addCell(bucket(x.t).cells, x.p, d.fine, usd, x.buy);
      // fills with the same time and side are one market order sweeping the book
      const key = x.t + (x.buy ? 'b' : 's'), o = orders.get(key) || { t: x.t, buy: x.buy, usd: 0, qty: 0 };
      o.usd += usd; o.qty += x.v; orders.set(key, o);
    }
    for (const o of orders.values()) if (o.usd >= 1000) d.big.push({ t: o.t, p: o.usd / o.qty, usd: o.usd, buy: o.buy });
    if (d.big.length > 30000) d.big.splice(0, 10000);
  }
  return {
    reset,
    live(list) {
      if (d.gapFrom != null && list.length) { d.gaps.push([d.gapFrom, list[0].t]); d.gapFrom = null; }
      if (d.firstLive == null && list.length) d.firstLive = list[0].t;
      add(list.filter(x => x.t > d.restEnd));
    },
    // recent trades from the REST API fill the minutes just before the page opened
    backfill(list) {
      if (d.since != null && d.firstLive == null) return;
      const older = list.filter(x => d.firstLive == null || x.t < d.firstLive);
      if (d.firstLive == null && older.length) d.restEnd = Math.max(...older.map(x => x.t));
      add(older);
    },
    gap() { if (d.since != null && d.gapFrom == null) d.gapFrom = Date.now(); },
    wall(side, price, usd) {
      const m = bucket(Date.now());
      if (!m[side] || usd > m[side].usd) m[side] = { p: price, usd };
    },
    candle(t0, t1) { return Calc.candleFlow(d, t0, Math.min(t1, Date.now() + 60000)); },
    get big() { return d.big; },
    get fine() { return d.fine; }
  };
})();
FlowData.reset();
