const test = require('node:test'), assert = require('node:assert');
const C = require('../calc.js');
const k = (t, o, h, l, c, v) => ({ t, o, h, l, c, v, q: v * c });
const day = 86400000;

test('vwap weights by volume and resets each UTC day', () => {
  const r = C.vwap([k(0, 10, 10, 10, 10, 1), k(60000, 20, 20, 20, 20, 3), k(day, 50, 50, 50, 50, 1)], '1');
  assert.equal(r[1].v, 17.5);
  assert.equal(r[2].v, 50);
});
test('profile finds the busiest price', () => {
  const p = C.profile([k(0, 100, 110, 100, 105, 10), k(1, 105, 106, 104, 105, 100)], 10);
  assert.ok(p.poc >= 104 && p.poc <= 107);
  assert.ok(p.val <= p.poc && p.vah >= p.poc);
});
test('swept liquidation levels are removed', () => {
  const z = C.liqZones([k(0, 100, 100, 100, 100, 10), k(1, 100, 100, 89, 100, 0)], 80, [10, 100]);
  assert.ok(!z.some(x => x.side === 'long'));
  assert.ok(z.some(x => x.side === 'short'));
});
test('order book snapshot then delta', () => {
  const b = { b: new Map(), a: new Map() };
  C.applyBook(b, 'snapshot', { b: [['100', '1'], ['99', '2']], a: [['101', '1']] });
  C.applyBook(b, 'delta', { b: [['100', '0'], ['98', '5']], a: [] });
  assert.deepEqual([...b.b], [[99, 2], [98, 5]]);
});
test('position size loses the chosen amount at the stop', () => {
  const r = C.position({ balance: 1000, riskPct: 1, entry: 100, stop: 98, leverage: 5, feePct: 0 });
  assert.equal(r.qty, 5); assert.equal(r.side, 'Long'); assert.deepEqual(r.targets, [102, 104, 106]);
  assert.equal(C.position({ balance: 1000, riskPct: 1, entry: 100, stop: 100, leverage: 5 }), null);
});
test('footprint separates buys and sells per bar', () => {
  const f = C.footprint([{ t: 0, p: 100, usd: 5, buy: true }, { t: 10, p: 100, usd: 3, buy: false }, { t: 61000, p: 110, usd: 1, buy: true }], 60000, 10);
  assert.equal(f.bars.length, 2); assert.deepEqual(f.bars[0].cells.get(0), [3, 5]);
});
test('key levels use the previous day and week', () => {
  const l = C.keyLevels([k(0, 1, 9, 0, 5, 1), k(day, 6, 7, 5, 6, 1)], [k(0, 2, 8, 1, 3, 1)]);
  assert.equal(l.find(x => x.short === 'PDH').price, 9);
});
test('rsi and bollinger basics', () => {
  const up = Array.from({ length: 30 }, (_, i) => i + 1);
  assert.equal(C.rsi(up, 14)[29], 100);
  assert.equal(C.rsi(new Array(30).fill(5), 14)[29], 50);
  assert.deepEqual(C.bollinger(new Array(20).fill(5))[19], { mid: 5, up: 5, low: 5 });
});
test('candle order flow is built from minute buckets and flags partial candles', () => {
  const cells = new Map(); C.addCell(cells, 100.4, 1, 5, true); C.addCell(cells, 100.6, 1, 3, false);
  assert.deepEqual(cells.get(100), [3, 5]);
  const m = x => ({ cells: x, bid: { p: 99, usd: 7 }, ask: null });
  const d = { since: 30000, gaps: [], gapFrom: null, minutes: new Map([[0, m(cells)], [1, m(cells)], [5, m(cells)]]) };
  const first = C.candleFlow(d, 0, 300000);
  assert.equal(first.buy, 10); assert.equal(first.delta, 4); assert.equal(first.partial, true);
  assert.equal(C.candleFlow(d, 300000, 600000).partial, false);
  assert.equal(C.candleFlow(d, 600000, 900000), null);
});
test('estimated candle profile keeps total volume and follows each range', () => {
  const r = C.rangeProfile([{ l: 10, h: 12, c: 11, v: 1, q: 100 }, { l: 11, h: 11, c: 11, v: 1, q: 50 }], 1);
  assert.equal(r.get(10), 50); assert.equal(r.get(11), 100); assert.equal([...r.values()].reduce((a, b) => a + b), 150);
});
test('order blocks: last down candle before a break upwards, dropped once closed through', () => {
  const cs = Array.from({ length: 20 }, (_, i) => k(i, 100, 101, 99, 100, 1));
  cs.push(k(20, 100, 100.5, 98, 99, 1), k(21, 99, 106, 99, 105, 1), k(22, 105, 107, 104, 106, 1), k(23, 106, 106, 106, 106, 1));
  const [b] = C.orderBlocks(cs);
  assert.deepEqual([b.bull, b.lo, b.hi, b.tested], [true, 98, 100.5, false]);
  assert.equal(C.orderBlocks([...cs, k(24, 106, 106, 90, 92, 1), k(25, 92, 92, 92, 92, 1)]).filter(x => x.bull).length, 0);
});
test('candle close time and countdown', () => {
  assert.equal(C.candleEnd(0, '5'), 300000);
  assert.equal(C.candleEnd(Date.UTC(2026, 11, 1), 'M'), Date.UTC(2027, 0, 1));
  assert.equal(C.countdown(65000), '01:05');
  assert.equal(C.countdown(3 * 3600000 + 1000), '3:00:01');
  assert.equal(C.countdown(2 * 86400000 + 5 * 3600000), '2d 05h');
  assert.equal(C.countdown(-5), '00:00');
});
test('walls: age and trading are kept, a wall removed untraded is reported', () => {
  const state = { b: new Map(), a: new Map(), pulled: null };
  const book = { b: new Map([[99, 100], [98, 1]]), a: new Map([[101, 80]]) };
  C.trackWalls(state, book, 100, 0);
  C.trackWalls(state, book, 100, 10000);
  assert.equal(state.b.get(99).since, 0);
  state.a.get(101).traded = 101 * 60;                 // eaten by real trades: not a trap
  book.a.delete(101);
  C.trackWalls(state, book, 100, 11000);
  assert.equal(state.pulled, null);
  book.b.delete(99);                                  // cancelled with nothing traded
  C.trackWalls(state, book, 99.2, 12000);              // price is near the wall
  assert.deepEqual([state.pulled.side, state.pulled.price], ['b', 99]);
  assert.equal(C.age(200000), '3m');
});
test('New York sessions start at 9:30 local, winter and summer', () => {
  assert.equal(C.sessionStart(Date.UTC(2026, 11, 31, 14, 30), 570), Date.UTC(2026, 11, 31, 14, 30));
  assert.equal(C.sessionStart(Date.UTC(2026, 11, 31, 14, 29), 570), Date.UTC(2026, 11, 30, 14, 30));
  assert.equal(C.sessionStart(Date.UTC(2026, 6, 1, 20), 570), Date.UTC(2026, 6, 1, 13, 30));
  assert.equal(C.sessionStart(Date.UTC(2026, 2, 8, 20), 0), Date.UTC(2026, 2, 8, 5));   // clocks change that day
  const cs = [k(Date.UTC(2026, 11, 30, 14), 1, 1, 1, 1, 1), k(Date.UTC(2026, 11, 30, 15), 1, 1, 1, 1, 1)];
  assert.equal(C.sessions(cs, 570).length, 2);
});
test('VWAP, days and weeks follow the New York trading day', () => {
  C.start = 570;
  const at = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m);
  assert.equal(C.anchorStart(at(31, 14), '5'), at(30, 14, 30));
  assert.equal(C.anchorStart(at(31, 15), '240'), at(28, 14, 30));   // week from Monday's open
  const r = C.vwap([k(at(31, 14), 10, 10, 10, 10, 1), k(at(31, 14, 30), 50, 50, 50, 50, 1)], '30');
  assert.equal(r[1].v, 50);
  const days = C.group([k(at(31, 14), 1, 9, 0, 5, 1), k(at(31, 14, 30), 6, 7, 5, 6, 1), k(at(31, 15), 6, 12, 4, 8, 1)], '1');
  assert.deepEqual(days.map(x => [x.o, x.h, x.l, x.c]), [[1, 9, 0, 5], [6, 12, 4, 8]]);
  const march = d => Date.UTC(2026, 2, d, 20);                      // clocks change inside this week
  assert.equal(C.anchorStart(march(6), '240'), C.anchorStart(march(8), '240'));
  C.start = null;
});
test('level alerts ring when price reaches a level, then stay quiet for a while', () => {
  const state = new Map(), lv = [{ id: 'x', name: 'VAL', price: 100 }], at = (p, t) => C.levelHits(state, p, lv, t).map(h => h.from);
  assert.deepEqual(at(105, 0), []);                  // first look never rings
  assert.deepEqual(at(99, 1000), ['above']);
  assert.deepEqual(at(101, 2000), []);               // still quiet
  assert.deepEqual(at(99, 400000), ['above']);
});
test('warning signs: absorption, divergence, liquidation spike and BTC', () => {
  const flat = Array.from({ length: 30 }, () => ({ o: 100, c: 100, h: 101, l: 99, buy: 50, sell: 50 }));
  assert.deepEqual(C.warnings({ mins: flat }), []);
  const heavy = flat.map((m, i) => i >= 25 ? { ...m, buy: 90, sell: 10 } : m);
  assert.deepEqual(C.warnings({ mins: heavy }).map(w => w.short), ['Buying absorbed']);
  const high = flat.map((m, i) => i === 25 ? { ...m, h: 105, buy: 10, sell: 90 } : m);
  assert.ok(C.warnings({ mins: high }).some(w => w.short === 'Bearish divergence'));
  assert.deepEqual(C.warnings({ mins: heavy.map(m => ({ ...m, buy: null })) }), []);   // nothing without recorded trades
  assert.deepEqual(C.warnings({ liqs: [{ t: 990000, long: true, usd: 2e5 }], now: 1e6 }).map(w => w.short), ['Longs liquidated']);
  assert.equal(C.warnings({ btc: -0.004 })[0].up, false);
});

test('trade check compares a planned trade with the readings', () => {
  const base = { side: 'Long', entry: 100, stop: 98, target: 106, feePct: 0.055, trend: [{ tf: '15m', up: true }, { tf: '1h', up: true }, { tf: '4h', up: false }],
    vwap: 99, near: 1, levels: [{ name: 'VAL', price: 99.5 }, { name: 'sell wall', price: 101 }], share: 0.7, cvd: 5000, priceMove: 0.01, oiMove: 0.02, funding: 0.0001, longPct: 55 };
  const state = (r, label) => r.items.find(i => i.label === label).state;
  const r = C.tradeCheck(base);
  for (const label of ['Bigger trend', 'Side of VWAP', 'Level behind you', 'Pressure, last 5m', 'New money, last 1h', 'Crowding', 'Reward vs risk']) assert.equal(state(r, label), 'yes', label);
  assert.equal(state(r, 'Path to target'), 'no');           // a wall closer than the stop distance
  const short = C.tradeCheck({ ...base, side: 'Short', stop: 102, target: 94 });
  assert.equal(state(short, 'Bigger trend'), 'no');
  assert.equal(state(short, 'Pressure, last 5m'), 'no');
  const wrong = C.tradeCheck({ ...base, levels: [{ name: 'Bear order block', price: 99.5 }, { name: 'Bull order block', price: 101 }] });
  assert.equal(state(wrong, 'Level behind you'), 'mid');    // resistance is not support
  assert.equal(state(wrong, 'Path to target'), 'yes');
  assert.equal(C.tradeCheck({ ...base, stop: 103 }).planned, false);   // stop on the wrong side
  assert.ok(!C.tradeCheck({ ...base, perp: false }).items.some(i => i.label === 'Crowding'));
});
