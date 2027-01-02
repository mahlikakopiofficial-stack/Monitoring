/* Trade check: one planned trade against everything the dashboard reads, plus warning signs. */
window.Check = (() => {
  let market = '', side = 'Long', m1 = [], btc = null, oi = null, longPct = null, result = null, warn = [], loaded = 0;
  const NAMES = { yes: 'Agrees', no: 'Against', mid: 'Neutral' };

  async function load(key) {
    const s = symbol, perp = cat === 'linear', part = async f => { try { await f(); } catch {} };
    const mine = () => key === market;
    await Promise.all([
      part(async () => { const cs = (await get(`kline?category=${cat}&symbol=${s}&interval=1&limit=61`)).list.map(toCandle).reverse(); if (mine()) m1 = cs; }),
      part(async () => {
        if (s.startsWith('BTC')) return;
        const cs = (await get(`kline?category=${cat}&symbol=BTCUSDT&interval=5&limit=4`)).list.map(toCandle).reverse();
        if (mine() && cs.length === 4) btc = cs[3].c / cs[0].o - 1;
      }),
      part(async () => {
        if (!perp) return;
        const l = (await get(`open-interest?category=linear&symbol=${s}&intervalTime=5min&limit=13`)).list;
        if (mine() && l.length === 13) oi = +l[0].openInterest / +l[12].openInterest - 1;
      }),
      part(async () => {
        if (!perp) return;
        const l = (await get(`account-ratio?category=linear&symbol=${s}&period=5min&limit=1`)).list;
        if (mine() && l.length) longPct = +l[0].buyRatio * 100;
      })
    ]);
  }

  function entryPrice() { return +$('tcEntry').value || +ticker.lastPrice || 0; }

  function update() {
    const key = `${cat}|${symbol}`;
    if (key !== market) {                      // a plan belongs to one market
      market = key; m1 = []; btc = oi = longPct = result = null; warn = []; loaded = 0;
      for (const id of ['tcEntry', 'tcStop', 'tcTarget']) $(id).value = '';
      $('tcMsg').textContent = '';
    }
    if (Date.now() - loaded > 20000 && !document.hidden) { loaded = Date.now(); load(key); }
    const now = Date.now() + clockSkew, done = m1.filter(c => c.t + 60000 <= now);
    const mins = done.map(c => { const f = FlowData.candle(c.t, c.t + 60000); return { ...c, buy: f && !f.partial ? f.buy : null, sell: f && !f.partial ? f.sell : null }; });
    // old readings must not look live
    const live = Date.now() - lastMsg < 10000;
    warn = live ? Calc.warnings({ mins, liqs: cat === 'linear' ? liqs : [], now, btc }) : [];

    const entry = entryPrice();
    $('tcWarn').innerHTML = warn.map(w => `<li class="${w.up ? 'up' : 'down'}">${w.text}</li>`).join('') || `<li>${live ? 'No warning signs now.' : 'Waiting for the live feed…'}</li>`;
    if (!entry || !candles.length || !live) { result = null; $('tcRows').innerHTML = ''; $('tcSum').textContent = 'Waiting for live data…'; return; }

    const vw = vwapNow().at(-1), base = candles.length > 15 && tf !== '1s' ? candles : m1;
    const f = flowSum(300), recent = [...seconds].filter(([s]) => s * 1000 > now - 300000).map(x => x[1]);
    const levels = [...MainChart.levels(), ...(window.Pro?.levels() || []).filter(l => /Previous/.test(l.name)).map(l => ({ name: l.short, price: l.price }))];
    result = Calc.tradeCheck({
      side, entry, stop: +$('tcStop').value, target: +$('tcTarget').value, feePct: +$('feePct').value,
      trend: [['15', '15m'], ['60', '1h'], ['240', '4h']].map(([i, name]) => ({ tf: name, up: mtf[i]?.ema ?? null })),
      vwap: vw && !vw.partial ? vw.v : null, near: base.length > 15 ? Calc.atr(base, 14) : entry * 0.001, levels,
      share: f.share, cvd: recent.reduce((s, x) => s + x.buy - x.sell, 0),
      priceMove: m1.length > 55 ? m1.at(-1).c / m1[0].o - 1 : null, oiMove: oi,
      funding: ticker.fundingRate ? +ticker.fundingRate : null, longPct, perp: cat === 'linear'
    });
    const count = s => result.items.filter(i => i.state === s).length;
    $('tcSum').innerHTML = `<b>${side} ${symbol}</b> at ${fp(entry)}${$('tcEntry').value ? '' : ' (live price)'} — <b class="up-t">${count('yes')} agree</b> · <b class="down-t">${count('no')} against</b> · ${count('mid')} neutral`;
    $('tcRows').innerHTML = result.items.map(i => `<tr class="${i.state}"><td>${i.label}</td><td><b>${NAMES[i.state]}</b></td><td>${i.value}</td></tr>`).join('')
      + (result.planned ? '' : `<tr class="mid"><td colspan="3">Enter a stop ${side === 'Long' ? 'below' : 'above'} entry and a target ${side === 'Long' ? 'above' : 'below'} it to check the path and reward.</td></tr>`);
    const p = size();
    $('tcSize').textContent = result.planned && p ? `Size ${+p.qty.toPrecision(5)} · margin ${money(p.margin)} · loss at stop about ${p.risk.toFixed(2)} USDT (balance and risk % from the Risk calculator)` : '';
  }

  const size = () => Calc.position({ balance: +$('balance').value, riskPct: +$('riskPct').value, entry: entryPrice(), stop: +$('tcStop').value, leverage: +$('leverage').value, feePct: +$('feePct').value });

  function save() {
    update();
    const p = size();
    if (!result?.planned || !p) return $('tcMsg').textContent = 'Enter a valid stop and target first.';
    window.Terminal.record({
      at: Date.now(), symbol, side, entry: entryPrice(), stop: +$('tcStop').value, target: +$('tcTarget').value, exit: null,
      qty: +p.qty.toPrecision(5), fee: +$('feePct').value, note: $('tcNote').value.slice(0, 200),
      checks: result.items.map(i => [i.label, i.state, i.value]), warnings: warn.map(w => w.short)
    });
    $('tcNote').value = '';
    $('tcMsg').textContent = 'Saved to the Journal with these readings.';
  }

  $('tcSide').onclick = e => {
    if (!e.target.dataset.side) return;
    side = e.target.dataset.side;
    for (const b of $('tcSide').children) b.classList.toggle('on', b === e.target);
    update();
  };
  $('tcNow').onclick = () => { if (+ticker.lastPrice) { $('tcEntry').value = +ticker.lastPrice; update(); } };
  for (const id of ['tcEntry', 'tcStop', 'tcTarget']) $(id).oninput = () => { $('tcMsg').textContent = ''; update(); };
  $('tcSave').onclick = save;
  setInterval(() => run(update), 1000);
  return { warnings: () => warn };
})();
