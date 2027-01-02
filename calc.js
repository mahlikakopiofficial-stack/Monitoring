/* Pure calculations (no DOM) so they can be tested with Node. */
const Calc = {
  // candle = {t,o,h,l,c,v,q}  (q = turnover in quote currency)
  // start = minutes after New York midnight when the trading day begins; null keeps UTC days
  start: null,
  anchorStart(t, tf) {
    if (this.start != null && !['D', 'W', 'M'].includes(tf)) {
      const open = this.sessionStart(t, this.start);
      if (!(+tf >= 120)) return open;
      // Monday's session of that New York week
      const local = open + this.nyOffset(open), monday = local - ((new Date(local).getUTCDay() + 6) % 7) * 86400000;
      return monday - this.nyOffset(monday - this.nyOffset(monday));
    }
    const d = new Date(t), day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (tf === 'W' || tf === 'M') return Date.UTC(d.getUTCFullYear(), 0, 1);
    if (tf === 'D') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    if (+tf >= 120) return day - ((d.getUTCDay() + 6) % 7) * 86400000;
    return day;
  },
  anchorName(tf) {
    if (tf === 'W' || tf === 'M') return 'yearly';
    if (tf === 'D') return 'monthly';
    return +tf >= 120 ? 'weekly' : 'daily';
  },
  // VWAP and standard deviation, restarting at each anchor period.
  // partial = history does not reach back to the start of that period.
  vwap(cs, tf) {
    let key = null, pv = 0, v = 0, p2v = 0, partial = false;
    return cs.map((c, i) => {
      const k = this.anchorStart(c.t, tf);
      if (k !== key) { key = k; pv = v = p2v = 0; partial = i === 0 && c.t > k; }
      const tp = (c.h + c.l + c.c) / 3;
      pv += tp * c.v; p2v += tp * tp * c.v; v += c.v;
      const w = v ? pv / v : tp;
      return { v: w, sd: v ? Math.sqrt(Math.max(0, p2v / v - w * w)) : 0, partial };
    });
  },
  // When the candle that opened at t closes.
  candleEnd(t, tf) {
    if (tf === 'M') { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); }
    return t + (tf === 'D' ? 86400000 : tf === 'W' ? 604800000 : tf === '1s' ? 1000 : +tf * 60000);
  },
  countdown(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000)), two = n => String(n).padStart(2, '0');
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    if (d) return `${d}d ${two(h)}h`;
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
  },
  // Follows the biggest book levels so a lasting wall can be told from one that flickers or is pulled.
  // state = {b: Map, a: Map, pulled}; each wall = {since, peak, usd, traded}
  trackWalls(state, book, mid, now, top = 5) {
    for (const side of ['b', 'a']) {
      for (const [price, w] of state[side]) {
        w.usd = price * (book[side].get(price) || 0);
        if (w.usd >= w.peak * 0.5) continue;
        state[side].delete(price);
        // gone while price was near, without much trading into it
        if (w.usd < w.peak * 0.2 && w.traded < w.peak * 0.2 && now - w.since >= 3000 && Math.abs(price / mid - 1) < 0.005)
          state.pulled = { side, price, usd: w.peak, traded: w.traded, t: now };
      }
      for (const [price, usd] of [...book[side]].map(([p, q]) => [p, p * q]).sort((a, b) => b[1] - a[1]).slice(0, top)) {
        const w = state[side].get(price);
        if (w) { w.usd = usd; w.peak = Math.max(w.peak, usd); }
        else state[side].set(price, { since: now, peak: usd, usd, traded: 0 });
      }
    }
  },
  age(ms) { const s = Math.floor(ms / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`; },
  // Daily sessions in New York time, daylight saving included. start = minutes after New York midnight.
  nyOffset(t) {
    const hour = Math.floor(t / 3600000), cache = this.nyCache || (this.nyCache = new Map());
    if (!cache.has(hour)) {
      this.nyFormat ||= new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric' });
      const p = Object.fromEntries(this.nyFormat.formatToParts(hour * 3600000).map(x => [x.type, +x.value]));
      cache.set(hour, Date.UTC(p.year, p.month - 1, p.day, p.hour) - hour * 3600000);
    }
    return cache.get(hour);
  },
  sessionStart(t, start) {
    const shift = start * 60000, local = t + this.nyOffset(t) - shift;
    const open = Math.floor(local / 86400000) * 86400000 + shift;
    return open - this.nyOffset(open - this.nyOffset(t));
  },
  sessions(cs, start) {
    const out = [];
    for (const c of cs) {
      const t = this.sessionStart(c.t, start);
      if (out.at(-1)?.start !== t) out.push({ start: t, candles: [] });
      out.at(-1).candles.push(c);
    }
    return out;
  },
  // Which levels the price has just reached. state remembers the side of each level the price was on,
  // so moving levels such as VWAP work too, and a level stays quiet for a while after it rings.
  levelHits(state, price, levels, now, quiet = 300000) {
    const hits = [];
    for (const l of levels) {
      const above = price >= l.price, seen = state.get(l.id);
      if (!seen) { state.set(l.id, { above, at: -Infinity }); continue; }
      if (seen.above !== above && now - seen.at >= quiet) { seen.at = now; hits.push({ ...l, from: seen.above ? 'above' : 'below' }); }
      seen.above = above;
    }
    return hits;
  },
  // Warning signs. mins = finished 1m candles, oldest first, each {h, l, o, c, buy, sell} (buy and sell
  // are null where trades were not recorded). up says which way the sign points.
  warnings({ mins = [], liqs = [], now = 0, btc = null }) {
    const out = [], known = m => m.buy != null;
    const last = mins.slice(-5);
    if (last.length === 5 && last.every(known)) {
      const buy = last.reduce((s, m) => s + m.buy, 0), sell = last.reduce((s, m) => s + m.sell, 0), share = buy / (buy + sell || 1);
      const range = mins.slice(-60).reduce((s, m) => s + m.h - m.l, 0) / Math.min(60, mins.length);
      const move = last[4].c - last[0].o;
      if (share >= 0.6 && move <= range * 0.3) out.push({ up: false, short: 'Buying absorbed', text: `Absorption: ${Math.round(share * 100)}% of the last 5 minutes was buying, but price did not rise.` });
      if (share <= 0.4 && move >= -range * 0.3) out.push({ up: true, short: 'Selling absorbed', text: `Absorption: ${Math.round((1 - share) * 100)}% of the last 5 minutes was selling, but price did not fall.` });
    }
    // divergence: a new price extreme in the last 10 minutes that cumulative delta does not confirm
    let from = mins.length;
    while (from > 0 && known(mins[from - 1])) from--;
    const run = mins.slice(Math.max(from, mins.length - 40));
    if (run.length >= 20) {
      let sum = 0;
      const pts = run.map(m => ({ h: m.h, l: m.l, cvd: sum += m.buy - m.sell }));
      const older = pts.slice(0, -10), recent = pts.slice(-10);
      const best = (list, f) => list.reduce((a, b) => f(b, a) ? b : a);
      const high = (a, b) => a.h > b.h, low = (a, b) => a.l < b.l;
      const h0 = best(older, high), h1 = best(recent, high), l0 = best(older, low), l1 = best(recent, low);
      if (h1.h > h0.h && h1.cvd < h0.cvd) out.push({ up: false, short: 'Bearish divergence', text: 'Divergence: price made a higher high, but CVD (buying minus selling) did not.' });
      if (l1.l < l0.l && l1.cvd > l0.cvd) out.push({ up: true, short: 'Bullish divergence', text: 'Divergence: price made a lower low, but CVD did not.' });
    }
    // liquidation spike: the last 5 minutes are far above the hour before
    for (const [long, who] of [[true, 'Longs'], [false, 'Shorts']]) {
      const sum = (a, b) => liqs.reduce((s, x) => x.long === long && x.t > now - a && x.t <= now - b ? s + x.usd : s, 0);
      const fresh = sum(300000, 0), usual = sum(3900000, 300000) / 12;
      if (fresh >= 100000 && fresh >= usual * 3) out.push({ up: !long, short: `${who} liquidated`, text: `Liquidation spike: ${who.toLowerCase()} worth $${Math.round(fresh / 1000)}k were force-closed in the last 5 minutes. Price can move fast both ways.` });
    }
    if (btc != null && Math.abs(btc) >= 0.002)
      out.push({ up: btc > 0, short: `BTC ${btc > 0 ? 'up' : 'down'} ${(Math.abs(btc) * 100).toFixed(2)}%`, text: `BTC moved ${btc > 0 ? 'up' : 'down'} ${(Math.abs(btc) * 100).toFixed(2)}% in the last 15 minutes. Other coins often follow it.` });
    return out;
  },
  // Each question about a planned trade gets 'yes' (agrees), 'no' (against) or 'mid' (neutral or unknown).
  tradeCheck({ side, entry, stop, target, feePct = 0, trend = [], vwap, near = 0, levels = [], share, cvd, priceMove, oiMove, funding, longPct, perp = true }) {
    const long = side === 'Long', d = long ? 1 : -1, items = [];
    const add = (label, state, value) => items.push({ label, state, value });
    const pick = (good, bad) => good ? 'yes' : bad ? 'no' : 'mid';
    const pct = x => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;

    const seen = trend.filter(t => t.up != null), withMe = seen.filter(t => t.up === long).length;
    add('Bigger trend', pick(withMe >= 2, seen.length - withMe >= 2), seen.length ? seen.map(t => `${t.tf} ${t.up ? 'up' : 'down'}`).join(' · ') : 'Not loaded yet');
    add('Side of VWAP', vwap == null ? 'mid' : pick((entry - vwap) * d >= 0, true), vwap == null ? 'Not enough history' : `Entry is ${entry >= vwap ? 'above' : 'below'} VWAP`);
    // buy walls and bull order blocks can only support, sell walls and bear order blocks can only resist
    const support = /buy wall|Bull order/, resist = /sell wall|Bear order/;
    const behind = levels.filter(l => !(long ? resist : support).test(l.name) && (entry - l.price) * d >= 0 && Math.abs(entry - l.price) <= near);
    add('Level behind you', behind.length ? 'yes' : 'mid', behind.length ? behind.slice(0, 3).map(l => l.name).join(', ') : `No ${long ? 'support' : 'resistance'} close to entry`);
    add('Pressure, last 5m', share == null ? 'mid' : pick((share - 0.5) * d >= 0.05, (share - 0.5) * d <= -0.05),
      share == null ? 'Waiting for trades' : `${Math.round(share * 100)}% buying · delta ${cvd >= 0 ? '+' : '-'}$${Math.round(Math.abs(cvd) / 1000)}k`);
    if (perp) {
      const ready = priceMove != null && oiMove != null;
      const joining = ready && oiMove > 0.001 && Math.abs(priceMove) > 0.001;
      add('New money, last 1h', joining ? pick(priceMove * d > 0, true) : 'mid', ready ? `Price ${pct(priceMove)} · open interest ${pct(oiMove)}` : 'Not loaded yet');
      const crowded = funding * d >= 0.0003 || (longPct != null && (long ? longPct >= 65 : longPct <= 35));
      add('Crowding', funding == null ? 'mid' : pick(!crowded, true), funding == null ? 'Not loaded yet'
        : `Funding ${(funding * 100).toFixed(4)}%${longPct == null ? '' : ` · ${Math.round(longPct)}% of accounts long`}`);
    }
    const planned = stop > 0 && target > 0 && (entry - stop) * d > 0 && (target - entry) * d > 0;
    if (!planned) return { planned, items, rr: null };
    const blocking = levels.filter(l => !(long ? support : resist).test(l.name) && (l.price - entry) * d > near * 0.1 && (target - l.price) * d > 0).sort((a, b) => (a.price - b.price) * d);
    const oneR = Math.abs(entry - stop);
    add('Path to target', !blocking.length ? 'yes' : Math.abs(blocking[0].price - entry) < oneR ? 'no' : 'mid',
      blocking.length ? `In the way: ${blocking.slice(0, 3).map(l => l.name).join(', ')}${blocking.length > 3 ? ` +${blocking.length - 3}` : ''}` : 'No level before the target');
    const fee = feePct / 100;
    const rr = (Math.abs(target - entry) - (target + entry) * fee) / (oneR + (entry + stop) * fee);
    add('Reward vs risk', pick(rr >= 2, rr < 1), `${rr.toFixed(2)} to 1 after fees`);
    return { planned, items, rr };
  },
  // Order blocks: the last opposite candle before a strong move that breaks the recent high or low.
  // Only closed candles count, and a block is dropped once a candle closes through it.
  orderBlocks(cs, keep = 3) {
    const n = cs.length - 1, found = [];                 // the newest candle is still forming
    for (let i = 14; i < n; i++) {
      const c = cs[i];
      if (c.c === c.o) continue;
      const bull = c.c < c.o, before = cs.slice(i - 10, i + 1);
      const level = bull ? Math.max(...before.map(x => x.h)) : Math.min(...before.map(x => x.l));
      const range = cs.slice(i - 14, i).reduce((s, x) => s + x.h - x.l, 0) / 14;
      let broke = 0;
      for (let j = i + 1; j <= Math.min(n - 1, i + 3); j++) {
        const x = cs[j];
        if (bull ? x.c < x.o : x.c > x.o) break;         // a later opposite candle is the block instead
        const move = bull ? x.c - c.l : c.h - x.c;
        if ((bull ? x.c > level : x.c < level) && move >= 1.5 * range) { broke = j; break; }
      }
      if (!broke) continue;
      let alive = true, tested = false;
      for (let j = broke + 1; j < n && alive; j++) {
        if (bull ? cs[j].c < c.l : cs[j].c > c.h) alive = false;
        else if (bull ? cs[j].l <= c.h : cs[j].h >= c.l) tested = true;
      }
      if (alive) found.push({ t: c.t, lo: c.l, hi: c.h, bull, tested });
    }
    return [true, false].flatMap(side => found.filter(b => b.bull === side).slice(-keep));
  },
  // Each candle's volume is spread evenly over its high-low range.
  profile(cs, n = 60) {
    if (!cs.length) return null;
    const lo = Math.min(...cs.map(c => c.l)), hi = Math.max(...cs.map(c => c.h));
    const step = (hi - lo) / n || 1, bins = new Array(n).fill(0);
    const idx = p => Math.min(n - 1, Math.max(0, Math.floor((p - lo) / step)));
    for (const c of cs) {
      const a = idx(c.l), b = idx(c.h);
      for (let i = a; i <= b; i++) bins[i] += c.v / (b - a + 1);
    }
    const total = bins.reduce((s, x) => s + x, 0);
    const poc = bins.indexOf(Math.max(...bins));
    let a = poc, b = poc, sum = bins[poc];           // value area = 70% of volume
    while (sum < total * 0.7 && (a > 0 || b < n - 1)) {
      const down = a > 0 ? bins[a - 1] : -1, up = b < n - 1 ? bins[b + 1] : -1;
      if (up >= down) sum += bins[++b]; else sum += bins[--a];
    }
    const mid = i => lo + (i + 0.5) * step;
    return { lo, step, bins, poc: mid(poc), vah: lo + (b + 1) * step, val: lo + a * step };
  },
  ema(vals, n) {
    const k = 2 / (n + 1); let e = vals[0];
    return vals.map(x => (e = x * k + e * (1 - k)));
  },
  // ESTIMATE ONLY. Assumes positions opened at each candle's typical price with common
  // leverage; drops levels that price has already traded through since then.
  liqZones(cs, bins = 80, levs = [10, 25, 50, 100], mmr = 0.005) {
    if (!cs.length) return [];
    const out = [];
    let minLater = Infinity, maxLater = -Infinity;
    for (let i = cs.length - 1; i >= 0; i--) {
      const c = cs[i], e = (c.h + c.l + c.c) / 3, w = (c.q || c.v * e) / levs.length;
      if (!w) { minLater = Math.min(minLater, c.l); maxLater = Math.max(maxLater, c.h); continue; }
      for (const L of levs) {
        const dist = 1 / L - mmr;
        const long = e * (1 - dist), short = e * (1 + dist);
        if (long < minLater) out.push({ price: long, side: 'long', w });
        if (short > maxLater) out.push({ price: short, side: 'short', w });
      }
      minLater = Math.min(minLater, c.l); maxLater = Math.max(maxLater, c.h);
    }
    const px = cs[cs.length - 1].c, lo = px * 0.88, step = px * 0.24 / bins;
    const sum = new Map();
    for (const z of out) {
      const i = Math.floor((z.price - lo) / step);
      if (i < 0 || i >= bins) continue;
      const key = i + z.side;
      const cur = sum.get(key) || { price: lo + (i + 0.5) * step, side: z.side, w: 0 };
      cur.w += z.w; sum.set(key, cur);
    }
    return [...sum.values()];
  },
  // Wilder's RSI, as TradingView calculates it.
  rsi(vals, n = 14) {
    const out = new Array(vals.length).fill(null); let up = 0, down = 0;
    for (let i = 1; i < vals.length; i++) {
      const d = vals[i] - vals[i-1], u = Math.max(d, 0), v = Math.max(-d, 0);
      if (i <= n) { up += u / n; down += v / n; } else { up = (up * (n - 1) + u) / n; down = (down * (n - 1) + v) / n; }
      if (i >= n) out[i] = down ? 100 - 100 / (1 + up / down) : up ? 100 : 50;
    }
    return out;
  },
  macd(vals) {
    const slow = this.ema(vals, 26), macd = this.ema(vals, 12).map((x, i) => x - slow[i]), signal = this.ema(macd, 9);
    return { macd, signal, hist: macd.map((x, i) => x - signal[i]) };
  },
  bollinger(vals, n = 20, k = 2) {
    return vals.map((_, i) => {
      if (i < n - 1) return null;
      const s = vals.slice(i - n + 1, i + 1), mid = s.reduce((a, b) => a + b, 0) / n;
      const sd = Math.sqrt(s.reduce((a, b) => a + (b - mid) ** 2, 0) / n);
      return { mid, up: mid + k * sd, low: mid - k * sd };
    });
  },
  atr(cs, n = 14) {
    const tr = cs.slice(1).map((c, i) => Math.max(c.h - c.l, Math.abs(c.h - cs[i].c), Math.abs(c.l - cs[i].c)));
    let a = tr.slice(0, n).reduce((s, x) => s + x, 0) / Math.min(n, tr.length);
    for (const x of tr.slice(n)) a = (a * (n - 1) + x) / n;
    return a;
  },
  // joins small candles into trading days (tf '1') or weeks (tf '120')
  group(cs, tf) {
    const out = [];
    for (const c of cs) {
      const t = this.anchorStart(c.t, tf), bar = out.at(-1);
      if (bar?.t !== t) out.push({ t, o: c.o, h: c.h, l: c.l, c: c.c });
      else { bar.h = Math.max(bar.h, c.h); bar.l = Math.min(bar.l, c.l); bar.c = c.c; }
    }
    return out;
  },
  keyLevels(days, weeks) {
    const out = [], add = (name, short, price) => out.push({ name, short, price });
    const d = days.at(-1), pd = days.at(-2), w = weeks.at(-1), pw = weeks.at(-2);
    if (d) add('Day open', 'DO', d.o);
    if (pd) { add('Previous day high', 'PDH', pd.h); add('Previous day low', 'PDL', pd.l); add('Previous day close', 'PDC', pd.c); }
    if (w) add('Week open', 'WO', w.o);
    if (pw) { add('Previous week high', 'PWH', pw.h); add('Previous week low', 'PWL', pw.l); }
    return out;
  },
  // Market sells x buys per price row, per time bar.
  footprint(prints, size, rows) {
    if (!prints.length) return null;
    let min = Infinity, max = -Infinity;
    for (const p of prints) { if (p.p < min) min = p.p; if (p.p > max) max = p.p; }
    const raw = (max - min) / rows || max * 0.00001;
    const mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(m => m * mag >= raw) * mag;
    const lo = Math.floor(min / step) * step, bars = new Map();
    let used = 1;
    for (const p of prints) {
      const t = Math.floor(p.t / size) * size, r = Math.floor((p.p - lo) / step);
      if (!bars.has(t)) bars.set(t, { t, cells: new Map() });
      const cells = bars.get(t).cells, c = cells.get(r) || [0, 0];
      c[p.buy ? 1 : 0] += p.usd; cells.set(r, c); used = Math.max(used, r + 1);
    }
    return { lo, step, rows: used, bars: [...bars.values()] };
  },
  // Position size from the amount you are prepared to lose, fees included.
  position({ balance, riskPct, entry, stop, leverage, feePct }) {
    if (!(balance > 0 && riskPct > 0 && entry > 0 && stop > 0 && leverage >= 1) || entry === stop) return null;
    const dist = Math.abs(entry - stop), dir = entry > stop ? 1 : -1;
    const perUnit = dist + (entry + stop) * (feePct || 0) / 100;
    const qty = balance * riskPct / 100 / perUnit;
    return {
      side: dir > 0 ? 'Long' : 'Short', qty, notional: qty * entry, margin: qty * entry / leverage,
      risk: qty * perUnit, targets: [1, 2, 3].map(k => entry + dir * k * dist),
      nearLiq: dist / entry >= 1 / leverage - 0.01
    };
  },
  niceStep(raw) {
    const mag = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 5, 10].find(m => m * mag >= raw * 0.999) * mag;
  },
  addCell(cells, price, step, usd, buy) {
    const k = Math.floor(price / step + 1e-6), c = cells.get(k) || [0, 0];     // [sell, buy]
    c[buy ? 1 : 0] += usd; cells.set(k, c);
  },
  // Volume by price row, estimated from smaller candles: each one is spread over its own range.
  rangeProfile(cs, step) {
    const rows = new Map();
    for (const c of cs) {
      const usd = c.q || c.v * (c.h + c.l + c.c) / 3, a = Math.floor(c.l / step), b = Math.floor(c.h / step);
      for (let r = a; r <= b; r++) {
        const share = c.h > c.l ? Math.max(0, Math.min(c.h, (r + 1) * step) - Math.max(c.l, r * step)) / (c.h - c.l) : 1;
        if (share > 0) rows.set(r, (rows.get(r) || 0) + usd * share);
      }
    }
    return rows;
  },
  // Everything collected between t0 and t1. partial = part of that period was not watched.
  candleFlow(d, t0, t1) {
    if (d.since == null || t1 <= d.since) return null;
    const cells = new Map();
    let buy = 0, sell = 0, bid = null, ask = null;
    for (let k = Math.floor(Math.max(t0, d.since - 60000) / 60000); k * 60000 < t1; k++) {
      const m = d.minutes.get(k);
      if (!m || k * 60000 < t0) continue;
      for (const [p, [s, b]] of m.cells) {
        const c = cells.get(p) || [0, 0];
        c[0] += s; c[1] += b; cells.set(p, c); sell += s; buy += b;
      }
      if (m.bid && (!bid || m.bid.usd > bid.usd)) bid = m.bid;
      if (m.ask && (!ask || m.ask.usd > ask.usd)) ask = m.ask;
    }
    if (!cells.size && !bid && !ask) return null;
    const partial = t0 < d.since || d.gaps.some(([a, b]) => a < t1 && b > t0) || (d.gapFrom != null && d.gapFrom < t1);
    return { cells, buy, sell, delta: buy - sell, bid, ask, partial };
  },
  // Local order book from Bybit snapshot + delta messages.
  applyBook(book, type, data) {
    if (type === 'snapshot') { book.b = new Map(); book.a = new Map(); }
    for (const side of ['b', 'a'])
      for (const [p, s] of data[side] || []) {
        if (+s === 0) book[side].delete(+p); else book[side].set(+p, +s);
      }
  }
};
if (typeof module !== 'undefined') module.exports = Calc;
