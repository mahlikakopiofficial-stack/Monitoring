/* Pure calculations (no DOM) so they can be tested with Node. */
const Calc = {
  // candle = {t,o,h,l,c,v,q}  (q = turnover in quote currency)
  anchorStart(t, tf) {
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
  // VWAP and standard deviation, restarting at each anchor period (UTC).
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
