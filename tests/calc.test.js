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
