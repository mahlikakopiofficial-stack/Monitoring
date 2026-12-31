/* Professional tools: positioning, footprint, tape, key levels, risk calculator, alerts. */
window.Pro = (() => {
  let prints = [], stats = { oi: [], ratio: [], funding: [] }, levels = [], generation = 0;
  let alerts = [];
  try { alerts = JSON.parse(store('alerts') || '[]'); } catch {}

  function trade(t, p, usd, buy) {
    prints.push({ t, p, usd, buy });
    if (prints.length > 90000) prints.splice(0, 30000);
  }

  function reset() {
    generation++;
    prints = []; stats = { oi: [], ratio: [], funding: [] }; levels = [];
    $('entry').value = ''; $('stop').value = '';
    load(); drawAll(); drawRisk(); drawAlerts();
  }

  async function load() {
    const mine = generation, s = symbol, per = $('statTf').value;
    const part = async (path, fn) => { try { const r = await get(path); if (mine === generation) fn(r.list); } catch {} };
    const perp = cat === 'linear';
    await Promise.all([
      perp && part(`open-interest?category=linear&symbol=${s}&intervalTime=${per}&limit=100`, l => stats.oi = l.map(x => ({ t: +x.timestamp, v: +x.openInterest })).reverse()),
      perp && part(`account-ratio?category=linear&symbol=${s}&period=${per}&limit=100`, l => stats.ratio = l.map(x => ({ t: +x.timestamp, v: +x.buyRatio * 100 })).reverse()),
      perp && part(`funding/history?category=linear&symbol=${s}&limit=60`, l => stats.funding = l.map(x => ({ t: +x.fundingRateTimestamp, v: +x.fundingRate * 100 })).reverse()),
      (async () => {
        try {
          // days and weeks start when the trading day does, like VWAP and the volume profile
          const cs = await klines(s, '30');
          if (mine === generation) levels = Calc.keyLevels(Calc.group(cs, '1'), Calc.group(cs, '120'));
        } catch {}
      })()
    ]);
    if (mine === generation) drawAll();
  }

  /* ----- positioning ----- */
  function spark(id, data, fmt, zero) {
    const { g, w, h } = ctx2d(id);
    if (data.length < 2) return text(g, 'No data', 6, 20);
    let lo = Math.min(...data.map(d => d.v)), hi = Math.max(...data.map(d => d.v));
    if (zero != null) { lo = Math.min(lo, zero); hi = Math.max(hi, zero); }
    const y = v => h - 6 - (v - lo) / (hi - lo || 1) * (h - 26), x = i => i / (data.length - 1) * (w - 4) + 2;
    if (zero != null) line(g, 0, y(zero), w, y(zero), '#666', [3, 3]);
    g.strokeStyle = BLUE; g.lineWidth = 2; g.beginPath();
    data.forEach((d, i) => g[i ? 'lineTo' : 'moveTo'](x(i), y(d.v))); g.stroke(); g.lineWidth = 1;
    text(g, fmt(data[data.length - 1].v), w - 4, 12, '#fff', 'right');
  }

  function drawPositioning() {
    const coin = v => v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : v.toFixed(1);
    spark('oiChart', stats.oi, coin);
    spark('ratioChart', stats.ratio, v => v.toFixed(1) + '% long', 50);
    spark('fundChart', stats.funding, v => v.toFixed(4) + '%', 0);
    let note = 'Waiting for data…';
    const o = stats.oi;
    if (o.length > 12 && candles.length > 1) {
      const from = o[o.length - 13].t, old = candles.find(c => c.t >= from);
      if (old && old.t - from < 2 * (candles[1].t - candles[0].t)) {
        const up = candles[candles.length - 1].c >= old.o, more = o[o.length - 1].v >= o[o.length - 13].v;
        note = `Last 12 periods: price ${up ? 'up' : 'down'}, open interest ${more ? 'up' : 'down'}. ` +
          (up ? (more ? 'New positions are joining the rise.' : 'The rise looks like shorts closing.')
              : (more ? 'New positions are joining the fall.' : 'The fall looks like longs closing.')) + ' A common reading, not a certainty.';
      } else note = 'Pick a longer candle timeframe to compare price with open interest.';
    }
    $('oiNote').textContent = note;
    const mark = +ticker.markPrice, index = +ticker.indexPrice;
    $('basis').textContent = mark && index ? `Mark ${fp(mark)} · Index ${fp(index)} · Premium ${((mark / index - 1) * 100).toFixed(3)}%` : '';
  }

  /* ----- footprint ----- */
  function drawFootprint() {
    const { g, w, h } = ctx2d('footprint');
    const size = +$('fpTf').value * 1000, count = w < 600 ? 3 : 7;
    const first = Math.floor(Date.now() / size) * size - (count - 1) * size;
    const data = Calc.footprint(prints.filter(p => p.t >= first), size, 22);
    if (!data) return text(g, 'Waiting for trades…', 10, 20);
    const right = 68, cw = (w - right) / count, rh = (h - 36) / data.rows;
    const y = r => (data.rows - 1 - r) * rh;
    for (let r = 0; r < data.rows; r++) text(g, fp(data.lo + r * data.step), w - right + 5, y(r) + rh / 2 + 4);
    data.bars.forEach(bar => {
      const i = (bar.t - first) / size, x = i * cw, max = Math.max(1, ...[...bar.cells.values()].map(c => c[0] + c[1]));
      let delta = 0;
      for (const [r, [sell, buy]] of bar.cells) {
        delta += buy - sell;
        rect(g, x + 2, y(r) + 1, cw - 4, rh - 2, (buy >= sell ? 'rgba(46,189,133,' : 'rgba(246,70,93,') + (0.12 + 0.5 * (sell + buy) / max) + ')');
        const hot = Math.max(sell, buy) >= 3 * Math.min(sell, buy) && sell + buy > max * 0.25;
        g.font = `${hot ? 'bold ' : ''}${cw < 110 ? 9 : 11}px system-ui`;
        text(g, `${money(sell).slice(1)} × ${money(buy).slice(1)}`, x + cw / 2, y(r) + rh / 2 + 4, hot ? GOLD : '#e6edf3', 'center');
      }
      g.font = '11px system-ui';
      text(g, `Δ ${money(delta)}`, x + cw / 2, h - 18, delta >= 0 ? UP : DOWN, 'center');
      text(g, clock(bar.t).slice(0, 5), x + cw / 2, h - 4, DIM, 'center');
    });
  }

  /* ----- tape ----- */
  function drawTape() {
    const min = +$('minTrade').value, rows = [];
    for (let i = prints.length - 1; i >= 0 && rows.length < 40; i--) {
      const x = prints[i];
      if (x.usd >= min) rows.push(`<tr class="${x.buy ? 'up-t' : 'down-t'}"><td>${clock(x.t)}</td><td>${x.buy ? 'Buy' : 'Sell'}</td><td>${fp(x.p)}</td><td>${money(x.usd)}</td></tr>`);
    }
    $('tape').innerHTML = rows.join('') || `<tr><td colspan="4">No trade of ${money(min)} or more yet</td></tr>`;
  }

  /* ----- key levels ----- */
  function drawLevels() {
    const px = +ticker.lastPrice || candles.at(-1)?.c;
    $('levels').innerHTML = !levels.length || !px ? '<tr><td colspan="3">Loading…</td></tr>' :
      [...levels].sort((a, b) => b.price - a.price).map(l => {
        const d = (l.price / px - 1) * 100;
        return `<tr><td>${l.name}</td><td>${fp(l.price)}</td><td class="${d >= 0 ? 'down-t' : 'up-t'}">${d >= 0 ? '+' : ''}${d.toFixed(2)}%</td></tr>`;
      }).join('');
    $('atr').textContent = candles.length > 15 ? `ATR(14) on this timeframe: ${fp(Calc.atr(candles, 14))}` : '';
  }

  /* ----- risk calculator ----- */
  function drawRisk() {
    const n = id => +$(id).value;
    const r = Calc.position({ balance: n('balance'), riskPct: n('riskPct'), entry: n('entry'), stop: n('stop'), leverage: n('leverage'), feePct: n('feePct') });
    if (!r) return $('riskOut').textContent = 'Enter balance, risk, entry and stop.';
    $('riskOut').innerHTML = `<b>${r.side}</b> · size <b>${+r.qty.toPrecision(5)}</b> ${symbol.replace(/USDT$|PERP$/, '')}<br>
      Position ${money(r.notional)} · margin ${money(r.margin)}<br>Loss at stop about ${r.risk.toFixed(2)} USDT, fees included<br>
      Targets before fees: 1R ${fp(r.targets[0])} · 2R ${fp(r.targets[1])} · 3R ${fp(r.targets[2])}
      ${r.margin > n('balance') ? '<br><span class="down-t">Margin is more than your balance. Lower the risk %.</span>' : ''}
      ${r.nearLiq ? '<br><span class="down-t">Warning: at this leverage you may be liquidated before your stop.</span>' : ''}`;
  }

  /* ----- alerts ----- */
  function beep() {
    try {
      const a = new AudioContext(), o = a.createOscillator();
      o.connect(a.destination); o.frequency.value = 880; o.start(); o.stop(a.currentTime + 0.6);
    } catch {}
  }
  function drawAlerts() {
    $('alerts').innerHTML = alerts.map((a, i) => `<tr class="${a.hit ? 'hit' : ''}"><td>${a.s}${a.c === 'spot' ? ' spot' : ''}</td><td>${a.above ? '≥' : '≤'} ${a.price}</td><td>${a.hit ? 'Triggered ' + clock(a.hit) : 'Watching'}</td><td><button data-i="${i}">Remove</button></td></tr>`).join('') || '<tr><td colspan="4">No alerts</td></tr>';
  }
  const priceOf = s => s === symbol && +ticker.lastPrice ? +ticker.lastPrice : +market.find(x => x.symbol === s)?.lastPrice;
  function checkAlerts() {
    let changed = false;
    for (const a of alerts) {
      const p = (a.c || 'linear') === cat && priceOf(a.s);
      if (a.hit || !p || (a.above ? p < a.price : p > a.price)) continue;
      a.hit = Date.now(); changed = true; beep(); navigator.vibrate?.(500);
      try { new Notification(`${a.s} reached ${a.price}`); } catch {}
    }
    if (changed) { store('alerts', JSON.stringify(alerts)); drawAlerts(); }
  }
  function addAlert() {
    const price = +$('alertPrice').value, now = priceOf(symbol);
    if (!(price > 0) || !now) return;
    alerts.push({ s: symbol, c: cat, price, above: price >= now });
    store('alerts', JSON.stringify(alerts)); $('alertPrice').value = ''; drawAlerts();
    try { Notification.requestPermission(); } catch {}
  }

  function drawAll() { run(drawPositioning, drawFootprint, drawTape, drawLevels); }

  $('statTf').onchange = load;
  $('fpTf').onchange = () => run(drawFootprint);
  for (const id of ['balance', 'riskPct', 'entry', 'stop', 'leverage', 'feePct']) {
    if (id !== 'entry' && id !== 'stop') $(id).value = store(id) || $(id).value;
    $(id).oninput = () => { store(id, $(id).value); drawRisk(); };
  }
  $('useLast').onclick = () => { const p = priceOf(symbol); if (p) { $('entry').value = p; drawRisk(); } };
  $('addAlert').onclick = addAlert;
  $('alerts').onclick = e => {
    if (e.target.dataset.i == null) return;
    alerts.splice(+e.target.dataset.i, 1); store('alerts', JSON.stringify(alerts)); drawAlerts();
  };
  setInterval(() => { drawAll(); checkAlerts(); }, 1000);
  setInterval(load, 60000);
  return { trade, reset, reload: load, levels: () => levels };
})();
window.Pro.reset();
