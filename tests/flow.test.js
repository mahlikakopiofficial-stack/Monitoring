const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), vm = require('vm');
const load = () => {
  const ctx = { Calc: require('../calc.js'), setInterval() {}, addEventListener() {}, document: { addEventListener() {} }, navigator: {} };
  vm.createContext(ctx);
  return vm.runInContext(fs.readFileSync(__dirname + '/../flow.js', 'utf8') + ';FlowData', ctx);
};

test('a flood of small trades does not push older $50k+ trades out', () => {
  const F = load(), trade = (t, usd) => ({ t, p: 100, v: usd / 100, buy: true });
  F.live(Array.from({ length: 100 }, (_, i) => trade(1000 + i, 60000)));
  for (let k = 0; k < 20; k++) F.live(Array.from({ length: 5000 }, (_, i) => trade(2000 + k * 5000 + i, k % 2 ? 2000 : 20000)));
  assert.equal(F.big.filter(o => o.usd >= 50000).length, 100);
  assert.ok(F.big.length <= 40000);
});
