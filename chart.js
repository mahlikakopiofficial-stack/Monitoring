/* Main chart, built on TradingView's open-source Lightweight Charts, with our overlays. */
const MainChart = (() => {
  const L = window.LightweightCharts;
  const OPTIONS = [
    ['vwap', 'VWAP', 1], ['bands', 'VWAP bands', 0], ['ema', 'EMA 20 / 50', 1], ['ema200', 'EMA 200', 0], ['bb', 'Bollinger 20, 2', 0],
    ['vol', 'Volume', 1], ['profile', 'Volume profile', 1], ['walls', 'Order book walls', 1], ['bubbles', 'Big trades (bubbles)', 1],
    ['heat', 'Liquidity heatmap', 0], ['liqs', 'Real liquidations', 1], ['zones', 'Liquidation zones (estimate)', 0], ['levels', 'Key levels', 0],
    ['rsi', 'RSI 14', 1], ['macd', 'MACD', 0], ['delta', 'Delta + CVD (live)', 0]
  ];
  let on = Object.fromEntries(OPTIONS.map(o => [o[0], !!o[2]]));
  let chart, candle, series = {}, lines = [], lineKey = '', markers, dataKey = '', builtKey = '', hover = null;
  const el = id => document.getElementById(id);
  const local = t => t / 1000 - new Date(t).getTimezoneOffset() * 60;    // show your own time zone

  function create() {
    try { Object.assign(on, JSON.parse(store('indicators') || '{}')); } catch {}
    chart = L.createChart(el('tv'), {
      autoSize: true,
      layout: { background: { color: '#131722' }, textColor: '#b2b5be', panes: { separatorColor: '#2a2e39' } },
      grid: { vertLines: { color: '#1f2430' }, horzLines: { color: '#1f2430' } },
      crosshair: { mode: L.CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#2a2e39' },
      timeScale: { borderColor: '#2a2e39', timeVisible: true, secondsVisible: false, rightOffset: 8 }
    });
    candle = chart.addSeries(L.CandlestickSeries, { upColor: '#089981', downColor: '#f23645', borderVisible: false, wickUpColor: '#089981', wickDownColor: '#f23645' });
    markers = L.createSeriesMarkers(candle, []);
    chart.subscribeCrosshairMove(p => { hover = p.time ?? null; legend(); });
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(overlay));
    el('menu').innerHTML = OPTIONS.map(([k, n]) => `<label><input type="checkbox" data-k="${k}" ${on[k] ? 'checked' : ''}> ${n}</label>`).join('');
    el('menu').onchange = e => { on[e.target.dataset.k] = e.target.checked; store('indicators', JSON.stringify(on)); builtKey = ''; dataKey = ''; drawChart(); };
    el('fit').onclick = () => { chart.timeScale().resetTimeScale(); chart.priceScale('right').applyOptions({ autoScale: true }); };
    el('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : el('chartbox').requestFullscreen?.();
  }

  // (re)create indicator series when the menu changes
  function build() {
    const key = JSON.stringify(on);
    if (key === builtKey) return;
    builtKey = key;
    for (const s of Object.values(series)) chart.removeSeries(s);
    series = {};
    const add = (name, type, opts, pane = 0) => series[name] = chart.addSeries(type, { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...opts }, pane);
    const ln = (name, color, pane, width = 1) => add(name, L.LineSeries, { color, lineWidth: width }, pane);
    if (on.vol) { add('vol', L.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' } }); chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } }); }
    if (on.vwap) ln('vwap', '#f0b90b', 0, 2);
    if (on.bands) for (const k of ['u1', 'l1', 'u2', 'l2']) ln(k, '#f0b90b66', 0);
    if (on.ema) { ln('ema20', '#2962ff', 0); ln('ema50', '#ab47bc', 0); }
    if (on.ema200) ln('ema200', '#ff9800', 0);
    if (on.bb) for (const k of ['bbm', 'bbu', 'bbl']) ln(k, '#26c6da99', 0);
    let pane = 1;
    if (on.rsi) { const s = ln('rsi', '#ab47bc', pane++); for (const price of [70, 30]) s.createPriceLine({ price, color: '#787b86', lineStyle: 2, lineWidth: 1, axisLabelVisible: false }); }
    if (on.macd) { add('hist', L.HistogramSeries, {}, pane); ln('macd', '#2962ff', pane); ln('signal', '#ff9800', pane++); }
    if (on.delta) { add('delta', L.HistogramSeries, { priceFormat: { type: 'volume' } }, pane); add('cvd', L.LineSeries, { color: '#58a6ff', priceScaleId: 'left', priceFormat: { type: 'volume' } }, pane); }
    chart.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 4));
  }

  const point = (c, v) => v == null || !isFinite(v) ? { time: local(c.t) } : { time: local(c.t), value: v };

  function values() {
    const closes = candles.map(c => c.c), out = {};
    const line = arr => candles.map((c, i) => point(c, arr[i]));
    if (series.vol) out.vol = candles.map(c => ({ time: local(c.t), value: c.v, color: c.c >= c.o ? '#08998155' : '#f2364555' }));
    if (series.vwap || series.u1) {
      const v = Calc.vwap(candles, tf);
      // hide the join between one VWAP period and the next, as TradingView does
      const pick = k => line(v.map(x => x.partial ? null : x.v + k * x.sd)).map((p, i) =>
        candles[i + 1] && Calc.anchorStart(candles[i].t, tf) !== Calc.anchorStart(candles[i + 1].t, tf) ? { ...p, color: 'rgba(0,0,0,0)' } : p);
      if (series.vwap) out.vwap = pick(0);
      if (series.u1) Object.assign(out, { u1: pick(1), l1: pick(-1), u2: pick(2), l2: pick(-2) });
    }
    for (const n of [20, 50, 200]) if (series['ema' + n]) out['ema' + n] = line(Calc.ema(closes, n));
    if (series.bbm) { const b = Calc.bollinger(closes); out.bbm = line(b.map(x => x?.mid)); out.bbu = line(b.map(x => x?.up)); out.bbl = line(b.map(x => x?.low)); }
    if (series.rsi) out.rsi = line(Calc.rsi(closes));
    if (series.macd) {
      const m = Calc.macd(closes);
      out.macd = line(m.macd); out.signal = line(m.signal);
      out.hist = candles.map((c, i) => ({ time: local(c.t), value: m.hist[i], color: m.hist[i] >= 0 ? '#08998199' : '#f2364599' }));
    }
    if (series.delta) {
      // only candles that have trades collected since the page was opened
      const by = new Map(); let i = 0, cvd = 0;
      for (const [s, v] of [...seconds].sort((a, b) => a[0] - b[0])) {
        const t = s * 1000;
        while (i < candles.length - 1 && candles[i + 1].t <= t) i++;
        if (candles.length && t >= candles[i].t) by.set(i, (by.get(i) || 0) + v.buy - v.sell);
      }
      out.delta = candles.map((c, j) => by.has(j) ? { time: local(c.t), value: by.get(j), color: by.get(j) >= 0 ? '#089981' : '#f23645' } : { time: local(c.t) });
      out.cvd = candles.map((c, j) => by.has(j) ? { time: local(c.t), value: cvd += by.get(j) } : { time: local(c.t) });
    }
    return out;
  }

  function priceLines() {
    const want = [];
    const m = mid();
    if (on.walls && m != null) for (const [side, color, name] of [[book.b, '#089981', 'Buy wall'], [book.a, '#f23645', 'Sell wall']]) {
      [...side].map(([p, q]) => [p, p * q]).sort((a, b) => b[1] - a[1]).slice(0, 2)
        .forEach(([p, usd]) => want.push({ price: p, color, title: `${name} ${money(usd)}`, lineStyle: 0, lineWidth: Math.min(4, 1 + Math.floor(usd / 1e6)) }));
    }
    if (on.levels) for (const l of window.Pro?.levels() || []) want.push({ price: l.price, color: '#9598a1', title: l.short, lineStyle: 1, lineWidth: 1 });
    if (on.profile && candles.length) {
      const p = visibleProfile();
      if (p) want.push({ price: p.poc, color: '#ff7b72', title: 'POC', lineStyle: 2, lineWidth: 1 },
        { price: p.vah, color: '#2962ff', title: 'VAH', lineStyle: 2, lineWidth: 1 }, { price: p.val, color: '#2962ff', title: 'VAL', lineStyle: 2, lineWidth: 1 });
    }
    const key = JSON.stringify(want);
    if (key === lineKey) return;
    lineKey = key;
    lines.forEach(l => candle.removePriceLine(l));
    lines = want.map(w => candle.createPriceLine({ axisLabelVisible: true, ...w }));
  }

  function visibleProfile() {
    const r = chart.timeScale().getVisibleLogicalRange();
    const cs = r ? candles.slice(Math.max(0, Math.floor(r.from)), Math.max(1, Math.ceil(r.to) + 1)) : candles.slice(-120);
    return cs.length ? Calc.profile(cs, 70) : null;
  }

  // profile, heatmap, liquidation zones and trade bubbles, drawn over the price pane
  function overlay() {
    const c = el('over'), box = el('tv'), r = window.devicePixelRatio || 1;
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !chart) return;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
    if (!candles.length) return;
    const plotW = chart.timeScale().width(), plotH = chart.panes()[0].getHeight();
    g.save(); g.beginPath(); g.rect(0, 0, plotW, plotH); g.clip();
    const y = p => candle.priceToCoordinate(p);
    const bar = (lo, hi, x, len, color) => { const a = y(hi), b = y(lo); if (a != null && b != null) { g.fillStyle = color; g.fillRect(x, a, len, Math.max(1, b - a - 1)); } };
    const m = mid();
    if (on.heat && m != null) {
      const step = m * 0.0002, bins = new Map();
      for (const [p, q] of [...book.b, ...book.a]) { const k = Math.floor(p / step); bins.set(k, (bins.get(k) || 0) + p * q); }
      const max = Math.max(1, ...bins.values());
      for (const [k, v] of bins) bar(k * step, (k + 1) * step, 0, plotW, `rgba(240,185,11,${0.45 * (v / max) ** 1.5})`);
    }
    if (on.profile) {
      const p = visibleProfile(), max = p && Math.max(...p.bins);
      if (max) p.bins.forEach((v, i) => {
        const lo = p.lo + i * p.step, len = v / max * plotW * 0.22;
        bar(lo, lo + p.step, plotW - len, len, lo >= p.val && lo < p.vah ? 'rgba(41,98,255,.30)' : 'rgba(120,123,134,.22)');
      });
    }
    if (on.zones && cat === 'linear') {
      const z = Calc.liqZones(candles.slice(-500)), max = Math.max(1, ...z.map(x => x.w)), half = candles.at(-1).c * 0.0015;
      for (const x of z) bar(x.price - half, x.price + half, 0, x.w / max * plotW * 0.18, x.side === 'long' ? 'rgba(8,153,129,.35)' : 'rgba(242,54,69,.35)');
    }
    if (on.bubbles) {
      // one bubble per candle, price row and side, so the chart stays readable
      const min = +el('minTrade').value, groups = new Map(), step = candles.at(-1).c * 0.0005;
      let i = 0;
      for (const t of trades) {
        if (t.usd < min) continue;
        while (i < candles.length - 1 && candles[i + 1].t <= t.t) i++;
        while (i > 0 && candles[i].t > t.t) i--;
        const k = `${i}|${Math.floor(t.p / step)}|${t.buy}`, cur = groups.get(k) || { i, p: t.p, buy: t.buy, usd: 0 };
        cur.usd += t.usd; groups.set(k, cur);
      }
      for (const b of groups.values()) {
        const x = chart.timeScale().timeToCoordinate(local(candles[b.i].t)), py = y(b.p);
        if (x == null || py == null) continue;
        g.beginPath(); g.arc(x, py, Math.min(22, 3 + Math.sqrt(b.usd / min) * 2), 0, 7);
        g.fillStyle = b.buy ? 'rgba(8,153,129,.45)' : 'rgba(242,54,69,.45)'; g.fill();
        g.strokeStyle = b.buy ? '#089981' : '#f23645'; g.stroke();
      }
    }
    g.restore();
  }

  function legend() {
    if (!candles.length) return el('legend').textContent = `${symbol} · loading…`;
    let i = candles.length - 1;
    if (hover != null) { const j = candles.findIndex(c => local(c.t) === hover); if (j >= 0) i = j; }
    const c = candles[i], ch = (c.c / c.o - 1) * 100, col = c.c >= c.o ? '#089981' : '#f23645';
    const parts = [];
    for (const [k, name, color] of [['vwap', 'VWAP', '#f0b90b'], ['ema20', 'EMA20', '#2962ff'], ['ema50', 'EMA50', '#ab47bc'], ['ema200', 'EMA200', '#ff9800'], ['rsi', 'RSI', '#ab47bc']]) {
      const at = local(c.t), v = series[k]?.data().find(p => p.time === at)?.value;
      if (v != null) parts.push(`<span style="color:${color}">${name} ${k === 'rsi' ? v.toFixed(1) : fp(v)}</span>`);
    }
    el('legend').innerHTML = `<b>${symbol}</b> · ${TFS.find(t => t[0] === tf)[1]} · Bybit ${cat === 'spot' ? 'spot' : 'perpetual'}<br>
      O <i style="color:${col}">${fp(c.o)}</i> H <i style="color:${col}">${fp(c.h)}</i> L <i style="color:${col}">${fp(c.l)}</i> C <i style="color:${col}">${fp(c.c)} (${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%)</i><br>${parts.join(' ')}`;
  }

  function markLiquidations() {
    const list = on.liqs && candles.length ? [...liqs].reverse().filter(x => x.usd >= 5000).map(x => {
      let i = candles.length - 1; while (i > 0 && candles[i].t > x.t) i--;
      return { time: local(candles[i].t), position: x.long ? 'belowBar' : 'aboveBar', shape: x.long ? 'arrowUp' : 'arrowDown', color: x.long ? '#f23645' : '#089981', usd: x.usd };
    }) : [];
    // one marker per candle and side
    const by = new Map();
    for (const x of list) { const k = x.time + x.position, cur = by.get(k); if (cur) cur.usd += x.usd; else by.set(k, { ...x }); }
    markers.setMarkers([...by.values()].sort((a, b) => a.time - b.time).map(x => ({ ...x, text: 'Liq ' + money(x.usd) })));
  }

  function draw() {
    if (!el('tv').clientWidth) return;                     // hidden workspace
    if (!chart) create();
    build();
    const key = `${cat}|${symbol}|${tf}|${candles[0]?.t}|${builtKey}`;
    if (!candles.length) {
      if (dataKey) { dataKey = ''; candle.setData([]); Object.values(series).forEach(s => s.setData([])); markers.setMarkers([]); }
      lines.forEach(l => candle.removePriceLine(l)); lines = []; lineKey = '';
      legend(); return overlay();
    }
    const d = dp(candles.at(-1).c);
    candle.applyOptions({ priceFormat: { type: 'price', precision: d, minMove: 10 ** -d } });
    const bars = candles.map(c => ({ time: local(c.t), open: c.o, high: c.h, low: c.l, close: c.c })), vals = values();
    const fresh = key !== dataKey || series.delta;
    if (fresh) {
      candle.setData(bars);
      for (const [k, s] of Object.entries(series)) s.setData(vals[k] || []);
      if (key !== dataKey) { chart.timeScale().resetTimeScale(); chart.priceScale('right').applyOptions({ autoScale: true }); }
      dataKey = key;
    } else {
      // update only the last bars so your scroll and zoom stay put
      const last = candle.data().at(-1)?.time;
      for (const b of bars.slice(-3)) if (b.time >= last) candle.update(b);
      for (const [k, s] of Object.entries(series)) for (const p of (vals[k] || []).slice(-3)) if (p.time >= last) s.update(p);
    }
    priceLines(); markLiquidations(); legend(); overlay();
  }
  return { draw };
})();
function drawChart() { MainChart.draw(); }

function drawWatch() {
  const box = document.getElementById('watch');
  const rows = market.filter(x => assets.has(x.symbol))
    .sort((a, b) => favs.has(b.symbol) - favs.has(a.symbol) || b.turnover24h - a.turnover24h).slice(0, 40);
  box.innerHTML = rows.map(x => {
    const c = x.price24hPcnt * 100;
    return `<tr data-s="${x.symbol}" class="${x.symbol === symbol ? 'sel' : ''}"><td>${favs.has(x.symbol) ? '★ ' : ''}${x.symbol}</td><td>${(+x.lastPrice).toFixed(assets.get(x.symbol).dp)}</td><td class="${c >= 0 ? 'up-t' : 'down-t'}">${c.toFixed(2)}%</td></tr>`;
  }).join('') || '<tr><td>Loading…</td></tr>';
}
