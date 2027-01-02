/* Main chart, built on TradingView's open-source Lightweight Charts, with our overlays. */
const MainChart = (() => {
  const L = window.LightweightCharts;
  const OPTIONS = [
    ['vwap', 'VWAP', 1], ['bands', 'VWAP bands', 0], ['ema', 'EMA 20 / 50', 0], ['ema200', 'EMA 200', 0], ['bb', 'Bollinger 20, 2', 0],
    ['vol', 'Volume', 1], ['profile', 'Volume profile', 1], ['walls', 'Order book walls', 0], ['bubbles', 'Big trades (bubbles)', 1],
    ['heat', 'Liquidity heatmap', 0], ['liqs', 'Real liquidations', 0], ['zones', 'Liquidation zones (estimate)', 0], ['levels', 'Key levels', 0],
    ['ob', 'Order blocks', 1], ['prior', 'Previous day POC / VAH / VAL', 1], ['inst', 'Large and block trades', 1],
    ['rsi', 'RSI 14', 0], ['macd', 'MACD', 0], ['delta', 'Delta + CVD (live)', 0]
  ];
  // two views, each remembering its own indicators
  const FLOW_ON = ['vwap', 'profile', 'walls', 'bubbles', 'liqs', 'delta', 'inst'];
  let mode = 'candles', on = {};
  const loadOn = () => {
    on = Object.fromEntries(OPTIONS.map(o => [o[0], mode === 'flow' ? FLOW_ON.includes(o[0]) : !!o[2]]));
    try { Object.assign(on, JSON.parse(store('layers-' + mode) || '{}')); } catch {}
    // bubbles used to be off in the Chart view: switch them on once, after that your choice is kept
    if (!store('bubbles-' + mode)) { on.bubbles = true; store('bubbles-' + mode, '1'); store('layers-' + mode, JSON.stringify(on)); }
  };
  let chart, candle, series = {}, lines = [], lineKey = '', markers, dataKey = '', builtKey = '', hover = null;
  const el = id => document.getElementById(id);
  const largeFrom = () => +store('large') || 1e6;
  // order flow of candle i: one-second candles are looked up directly
  const flowAt = i => tf === '1s' ? FlowData.second(candles[i].t) : FlowData.candle(candles[i].t, endOf(i));
  function candleIndex(t) {                      // the candle that contains time t
    let a = 0, b = candles.length - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (candles[m].t <= t) a = m; else b = m - 1; }
    return a;
  }
  const local = t => t / 1000 - new Date(t).getTimezoneOffset() * 60;    // show your own time zone
  // chart times are already shifted to your time zone, so read them as UTC
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const two = n => String(n).padStart(2, '0');
  const dayText = d => `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const timeText = d => `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` + (tf === '1s' ? `:${two(d.getUTCSeconds())}` : '');
  const crosshairTime = t => {
    const d = new Date(t * 1000);
    return `${dayText(d)} '${String(d.getUTCFullYear()).slice(2)}` + (['D', 'W', 'M'].includes(tf) ? '' : `  ${timeText(d)}`);
  };
  const tickText = (t, type) => {            // 0 year, 1 month, 2 day, 3 and 4 time of day
    const d = new Date(t * 1000);
    return type === 0 ? String(d.getUTCFullYear()) : type === 1 ? MONTHS[d.getUTCMonth()] : type === 2 ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : timeText(d);
  };
  const serverNow = () => Date.now() + clockSkew;
  const timeLeft = () => tf === '1s' || !candles.length ? null : Calc.countdown(Calc.candleEnd(candles.at(-1).t, tf) - serverNow());

  function create() {
    mode = store('view') === 'flow' ? 'flow' : 'candles';
    loadOn();
    chart = L.createChart(el('tv'), {
      autoSize: true,
      layout: { background: { color: '#131722' }, textColor: '#b2b5be', panes: { separatorColor: '#2a2e39' } },
      grid: { vertLines: { color: '#1f2430' }, horzLines: { color: '#1f2430' } },
      crosshair: { mode: L.CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#2a2e39' },
      timeScale: { borderColor: '#2a2e39', timeVisible: true, secondsVisible: false, rightOffset: 8, tickMarkFormatter: tickText },
      localization: { timeFormatter: crosshairTime }
    });
    candle = chart.addSeries(L.CandlestickSeries, { upColor: '#089981', downColor: '#f23645', borderVisible: false, wickUpColor: '#089981', wickDownColor: '#f23645' });
    markers = L.createSeriesMarkers(candle, []);
    chart.subscribeCrosshairMove(p => { hover = p.time ?? null; legend(); });
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(overlay));
    let queued = false;
    const redraw = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; legend(); overlay(); }); };
    for (const type of ['wheel', 'pointermove', 'pointerup', 'touchmove', 'dblclick']) el('tv').addEventListener(type, redraw, { passive: true });
    const zoom = k => { chart.timeScale().applyOptions({ barSpacing: Math.min(180, Math.max(3, spacing() * k)) }); redraw(); };
    el('zoomIn').onclick = () => zoom(1.4);
    el('zoomOut').onclick = () => zoom(1 / 1.4);
    const menu = () => el('menu').innerHTML = OPTIONS.map(([k, n]) => `<label><input type="checkbox" data-k="${k}" ${on[k] ? 'checked' : ''}> ${n}</label>`).join('')
      + `<label>Trading day starts <select id="profileStart">${[[570, 'NY open 9:30'], [480, 'NY 8:00'], [0, 'NY midnight'], [-1, 'Profile: screen only']].map(([v, n]) => `<option value="${v}" ${v === profileStart() ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`
      + `<label>Large trade from <select id="largeFrom">${[1e5, 25e4, 5e5, 1e6, 2e6, 5e6].map(v => `<option value="${v}" ${v === largeFrom() ? 'selected' : ''}>${money(v)}</option>`).join('')}</select></label>`;
    const setMode = next => {
      mode = next; store('view', mode); loadOn(); menu(); builtKey = ''; dataKey = '';
      for (const b of el('modes').children) b.classList.toggle('on', b.dataset.mode === mode);
      el('key').hidden = mode !== 'flow';
      drawChart();
    };
    menu();
    for (const b of el('modes').children) b.classList.toggle('on', b.dataset.mode === mode);
    el('key').hidden = mode !== 'flow';
    alertsLabel();
    el('alertsBtn').onclick = () => {
      store('levelAlerts', alertsOn() ? 'off' : 'on'); alertsLabel(); heard.clear(); recent = []; showAlerts();
      if (alertsOn()) { beep(); try { Notification.requestPermission(); } catch {} }   // phones allow sound only after a tap
    };
    addEventListener('pointerdown', () => { if (alertsOn()) { audio ||= new AudioContext(); audio.resume(); } });
    el('toast').onclick = () => { recent = []; showAlerts(); };
    el('modes').onclick = e => { if (e.target.dataset.mode) setMode(e.target.dataset.mode); };
    el('bubbleSize').innerHTML = el('minTrade').innerHTML;
    el('minTrade').value = el('bubbleSize').value = store('bubble') || '50000';
    el('bubbleSize').onchange = el('minTrade').onchange = e => { el('minTrade').value = el('bubbleSize').value = e.target.value; store('bubble', e.target.value); overlay(); };
    el('menu').onchange = e => { if (e.target.id === 'profileStart') { store('profileStart', e.target.value); setDayStart(); dayVwap.clear(); dayLast = null; if (tf === '1s') loadDayVwap(session).catch(() => {}); window.Pro?.reload(); draw(); priceLines(); return legend(); } if (e.target.id === 'largeFrom') { store('large', e.target.value); legend(); return overlay(); } on[e.target.dataset.k] = e.target.checked; store('layers-' + mode, JSON.stringify(on)); builtKey = ''; dataKey = ''; drawChart(); };
    el('fit').onclick = () => { chart.timeScale().resetTimeScale(); chart.priceScale('right').applyOptions({ autoScale: true }); };
    // iPhone Safari has no element full screen, so fill the page with CSS instead
    el('full').onclick = () => el('full').textContent = el('chartbox').classList.toggle('max') ? 'Exit full screen' : 'Full';
  }

  // (re)create indicator series when the menu changes
  function build() {
    const key = mode + JSON.stringify(on);
    if (key === builtKey) return;
    builtKey = key;
    for (const s of Object.values(series)) chart.removeSeries(s);
    series = {};
    const add = (name, type, opts, pane = 0) => series[name] = chart.addSeries(type, { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...opts }, pane);
    const ln = (name, color, pane, width = 1) => add(name, L.LineSeries, { color, lineWidth: width }, pane);
    if (on.vol) { add('vol', L.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' } }); chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } }); }
    if (on.vwap) add('vwap', L.LineSeries, { color: '#f0b90b', lineWidth: 3, title: 'VWAP', lastValueVisible: true });
    if (on.bands) for (const k of ['u1', 'l1', 'u2', 'l2']) ln(k, '#f0b90b66', 0);
    if (on.ema) { ln('ema20', '#2962ff', 0); ln('ema50', '#ab47bc', 0); }
    if (on.ema200) ln('ema200', '#ff9800', 0);
    if (on.bb) for (const k of ['bbm', 'bbu', 'bbl']) ln(k, '#26c6da99', 0);
    let pane = 1;
    if (on.rsi) { const s = ln('rsi', '#ab47bc', pane++); for (const price of [70, 30]) s.createPriceLine({ price, color: '#787b86', lineStyle: 2, lineWidth: 1, axisLabelVisible: false }); }
    if (on.macd) { add('hist', L.HistogramSeries, {}, pane); ln('macd', '#2962ff', pane); ln('signal', '#ff9800', pane++); }
    if (on.delta) { add('delta', L.HistogramSeries, { priceFormat: { type: 'volume' } }, pane); add('cvd', L.LineSeries, { color: '#58a6ff', priceScaleId: 'cvd', priceFormat: { type: 'volume' } }, pane); }
    chart.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 4));
    // in order flow view the candles are drawn by us, together with their numbers
    const flow = mode === 'flow', none = 'rgba(0,0,0,0)';
    candle.applyOptions({ upColor: flow ? none : '#089981', downColor: flow ? none : '#f23645', wickUpColor: flow ? none : '#089981', wickDownColor: flow ? none : '#f23645' });
    topMargin = 0; fitLegend();
  }

  // keep candles and order flow below the text in the top left corner, on any screen size
  let topMargin = 0;
  function fitLegend() {
    const height = chart.panes()[0]?.getHeight();
    const top = height > 0 ? Math.min(0.42, Math.max(0.1, (el('legend').offsetHeight + 20) / height)) : 0.2;
    if (Math.abs(top - topMargin) < 0.015) return;
    topMargin = top;
    chart.priceScale('right').applyOptions({ scaleMargins: { top, bottom: mode === 'flow' ? 0.18 : 0.08 } });
    requestAnimationFrame(overlay);
  }

  const point = (c, v) => v == null || !isFinite(v) ? { time: local(c.t) } : { time: local(c.t), value: v };

  function values() {
    const closes = candles.map(c => c.c), out = {};
    const line = arr => candles.map((c, i) => point(c, arr[i]));
    if (series.vol) out.vol = candles.map(c => ({ time: local(c.t), value: c.v, color: c.c >= c.o ? '#08998155' : '#f2364555' }));
    if (series.vwap || series.u1) {
      const v = vwapNow();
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
      // the same per-candle numbers as the order flow view; empty where nothing was collected
      let cvd = 0;
      const flow = candles.map((c, i) => { const f = flowAt(i); return f?.cells.size ? f : null; });
      const newDay = i => i > 0 && !['D', 'W', 'M'].includes(tf) && Calc.sessionStart(candles[i].t, Calc.start) !== Calc.sessionStart(candles[i - 1].t, Calc.start);
      out.delta = candles.map((c, i) => flow[i] ? { time: local(c.t), value: flow[i].delta, color: flow[i].delta >= 0 ? '#089981' : '#f23645' } : { time: local(c.t) });
      out.cvd = candles.map((c, i) => { if (newDay(i)) cvd = 0; return flow[i] ? { time: local(c.t), value: cvd += flow[i].delta } : { time: local(c.t) }; });
    }
    return out;
  }

  // how long the wall has stood and how much has traded into it
  const wallNote = w => w ? ` · ${Calc.age(Date.now() - w.since)}${w.traded >= 1000 ? ` · hit ${money(w.traded)}` : ''}` : ' · new';
  function pulledText() {
    const p = on.walls && walls.pulled;
    if (!p || Date.now() - p.t > 60000) return '';
    return `<br><b style="color:#f0b90b">⚠ ${p.side === 'b' ? 'Buy' : 'Sell'} wall ${money(p.usd)} at ${fp(p.price)} pulled</b> ${Calc.age(Date.now() - p.t)} ago, ${p.traded >= 1000 ? `only ${money(p.traded)} traded` : 'no trades into it'}`;
  }

  // Yesterday's profile (the trading day before this one), from 5m candles so every timeframe agrees
  let prior = { key: '', at: 0, value: null };
  function priorProfile() {
    const open = Calc.sessionStart(Date.now(), Calc.start), key = `${cat}|${symbol}|${open}`;
    if (prior.key !== key) prior = { key, at: 0, value: null };
    if (!prior.value && Date.now() - prior.at > 30000) {
      prior.at = Date.now();
      klines(symbol, '5').then(cs => {
        const from = Calc.sessionStart(open - 1, Calc.start), day = cs.filter(c => c.t >= from && c.t < open);
        // a market listed part way through that day has no complete profile
        if (prior.key === key && day.length && cs[0].t <= from) prior.value = Calc.profile(day, 70);
      }).catch(() => {});
    }
    return prior.value;
  }

  // alerts when the price reaches a level
  const heard = new Map();
  let audio = null, recent = [], watching = '';
  const alertsOn = () => store('levelAlerts') === 'on';
  function beep() {
    try {
      audio ||= new AudioContext(); audio.resume();
      const o = audio.createOscillator(), g = audio.createGain();
      o.connect(g); g.connect(audio.destination); o.frequency.value = 880; g.gain.value = 0.2;
      o.start(); o.stop(audio.currentTime + 0.35);
    } catch {}
  }
  function alertLevels() {
    const out = [], add = (name, price, id = name) => price > 0 && out.push({ id: `${cat}|${symbol}|${id}`, name, price });
    const v = vwapNow().at(-1), p = todayLevels(), y = priorProfile();
    if (v && !v.partial) add('VWAP', v.v);
    if (p) { add('POC', p.poc); add('VAH', p.vah); add('VAL', p.val); }
    if (y) { add('yesterday POC', y.poc); add('yesterday VAH', y.vah); add('yesterday VAL', y.val); }
    for (const b of Calc.orderBlocks(candles.slice(-500), 1)) {
      const edge = b.bull ? b.hi : b.lo;
      add(`${b.bull ? 'Bull' : 'Bear'} order block`, edge, `ob|${tf}|${b.t}`);
    }
    // only walls that have stood for a while, so a flickering one stays silent
    for (const [side, name] of [[walls.b, 'buy wall'], [walls.a, 'sell wall']])
      [...side].filter(([, w]) => Date.now() - w.since >= 30000).sort((a, b) => b[1].usd - a[1].usd).slice(0, 2)
        .forEach(([price, w]) => add(`${money(w.usd)} ${name}`, price, `${name}|${price}`));
    return out;
  }
  function showAlerts() {
    recent = recent.filter(a => Date.now() - a.t < 20000).slice(-3);
    el('toast').hidden = !recent.length;
    el('toast').innerHTML = recent.map(a => `<div>🔔 ${a.text}</div>`).join('');
  }
  function watchLevels() {
    showAlerts();
    // a different market or timeframe moves the levels, so start watching afresh instead of ringing
    if (watching !== `${cat}|${symbol}|${tf}`) { watching = `${cat}|${symbol}|${tf}`; heard.clear(); return; }
    const price = +ticker.lastPrice;
    if (!alertsOn() || !price || !candles.length || Date.now() - lastMsg > 5000) return;
    const hits = Calc.levelHits(heard, price, alertLevels(), Date.now());
    if (!hits.length) return;
    for (const h of hits) recent.push({ t: Date.now(), text: `<b>${symbol}</b> reached ${h.name} ${fp(h.price)} from ${h.from}` });
    beep(); if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(300);
    try { if (Notification.permission === 'granted') new Notification(`${symbol} reached ${hits.map(h => h.name).join(', ')}`); } catch {}
    showAlerts();
  }
  setInterval(watchLevels, 1000);
  const alertsLabel = () => { el('alertsBtn').textContent = alertsOn() ? '🔔 Alerts on' : '🔕 Alerts off'; el('alertsBtn').classList.toggle('on', alertsOn()); };

  function priceLines() {
    const want = [];
    const m = mid();
    if (on.walls && mode !== 'flow' && m != null) for (const [side, color, name] of [[book.b, '#089981', 'Buy wall'], [book.a, '#f23645', 'Sell wall']]) {
      [...side].map(([p, q]) => [p, p * q]).sort((a, b) => b[1] - a[1]).slice(0, 2)
        .forEach(([p, usd]) => want.push({ price: p, color, title: `${name} ${money(usd)}${wallNote(side === book.b ? walls.b.get(p) : walls.a.get(p))}`, lineStyle: 0, lineWidth: Math.min(4, 1 + Math.floor(usd / 1e6)) }));
    }
    if (on.levels) for (const l of window.Pro?.levels() || []) want.push({ price: l.price, color: '#9598a1', title: l.short, lineStyle: 1, lineWidth: 1 });
    if (on.profile && candles.length) {
      const p = todayLevels();
      if (p) want.push({ price: p.vah, color: '#3d7bff', title: 'VAH top', lineStyle: 0, lineWidth: 2 },
        { price: p.poc, color: '#ff8c42', title: 'POC', lineStyle: 0, lineWidth: 2 }, { price: p.val, color: '#3d7bff', title: 'VAL low', lineStyle: 0, lineWidth: 2 });
    }
    const y = on.prior && priorProfile();
    if (y) for (const [price, title] of [[y.vah, 'Y-VAH'], [y.poc, 'Y-POC'], [y.val, 'Y-VAL']]) want.push({ price, color: '#8f95a3', title, lineStyle: 2, lineWidth: 1 });
    const key = JSON.stringify(want);
    if (key === lineKey) return;
    lineKey = key;
    lines.forEach(l => candle.removePriceLine(l));
    lines = want.map(w => candle.createPriceLine({ axisLabelVisible: true, ...w }));
  }

  // Volume profile per day. Minutes after New York midnight, or -1 for the candles on screen.
  const profileStart = () => +(store('profileStart') ?? 570);
  let detail = { key: '', at: 0, cs: [] };
  // smaller candles for timeframes that cannot be split exactly at the session start
  function sessionData() {
    if (profileStart() < 0 || ['360', '720', 'D', 'W', 'M'].includes(tf)) return null;
    if (!['1s', '60', '120', '240'].includes(tf)) return candles;
    const step = tf === '1s' ? '1' : '30', key = `${cat}|${symbol}|${step}`;
    if (detail.key !== key) detail = { key, at: 0, cs: [] };
    if (Date.now() - detail.at > 30000) {
      detail.at = Date.now();
      klines(symbol, step).then(cs => { if (detail.key === key) detail.cs = cs; overlay(); }).catch(() => {});
    }
    return detail.cs.length ? detail.cs : null;
  }
  let sessionCache = { key: '', list: [] };
  function sessionList() {
    const src = sessionData();
    if (!src?.length) return null;
    const last = src.at(-1), key = [cat, symbol, tf, profileStart(), src.length, src[0].t, last.t, last.v].join('|');
    if (key !== sessionCache.key) sessionCache = { key, list: Calc.sessions(src, profileStart()).slice(-12).map((s, i, all) => ({
      start: s.start, profile: Calc.profile(s.candles, 70),
      partial: s.candles[0].t > s.start + 30 * 60000 })) };
    return sessionCache.list;
  }
  const sessionName = s => `${dayText(new Date(local(s.start) * 1000))} ${timeText(new Date(local(s.start) * 1000)).slice(0, 5)}`;

  function drawProfile(g, plotW, plotH, p, x, width, y, old = false) {
    const max = Math.max(...p.bins);
    if (max) p.bins.forEach((v, i) => {
      const lo = p.lo + i * p.step, a = y(lo + p.step), b = y(lo);
      if (a == null || b == null) return;
      g.fillStyle = !old && lo >= p.val && lo < p.vah ? 'rgba(41,98,255,.32)' : `rgba(120,123,134,${old ? 0.14 : 0.22})`;
      g.fillRect(x, a, v / max * width, Math.max(1, b - a - 1));
    });
  }
  // each day's profile starts where that day starts; the one running off the left edge sits at the edge
  function sessionProfiles(g, plotW, plotH, list, y) {
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const xAt = t => {
      if (t > candles.at(-1).t) return null;
      return chart.timeScale().timeToCoordinate(local(candles[t <= candles[0].t ? 0 : candleIndex(t - 1) + 1].t));
    };
    list.forEach((s, n) => {
      const next = list[n + 1], from = xAt(s.start), to = next ? xAt(next.start) : null;
      if ((to != null && to <= 0) || (from != null && from >= plotW)) return;
      // a session newer than the newest candle shown has nowhere to start yet
      const x = from == null ? (tf === '1s' && !next ? 0 : null) : Math.max(0, from);
      if (x == null) return;
      const room = (to ?? plotW) - x, width = Math.max(plotW * 0.12, Math.min(plotW * 0.2, room * 0.45));
      drawProfile(g, plotW, plotH, s.profile, x, next ? Math.min(width, Math.max(2, room)) : width, y, !!next);
      if (from != null && from > 0) {
        g.strokeStyle = 'rgba(178,181,190,.5)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(from, 0); g.lineTo(from, plotH); g.stroke(); g.setLineDash([]);
        label(g, `NY day ${sessionName(s)}${s.partial ? ' (part)' : ''}`, from + 4, plotH - (mode === 'flow' ? 62 : 6), '#b2b5be', 'left', true);
      }
    });
  }

  function visibleProfile() {
    const list = sessionList();
    if (list) return list.at(-1).profile;          // today's session
    const r = chart.timeScale().getVisibleLogicalRange();
    const cs = r ? candles.slice(Math.max(0, Math.floor(r.from)), Math.max(1, Math.ceil(r.to) + 1)) : candles.slice(-120);
    return cs.length ? Calc.profile(cs, 70) : null;
  }

  // In the first hour of a new trading day there is too little volume for today's levels to mean much
  const forming = () => { const l = candles.length && sessionList(); return !!l && Date.now() + clockSkew - l.at(-1).start < 3600000; };
  const todayLevels = () => forming() ? null : visibleProfile();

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
      const list = sessionList(), now = todayLevels();
      if (now) {
        const from = list ? Math.max(0, chart.timeScale().timeToCoordinate(local(candles[candleIndex(list.at(-1).start - 1) + 1]?.t ?? candles[0].t)) ?? 0) : 0;
        bar(now.val, now.vah, from, plotW - from, 'rgba(41,98,255,.09)');
      }
      if (list) sessionProfiles(g, plotW, plotH, list, y);
      else { const p = visibleProfile(); if (p) drawProfile(g, plotW, plotH, p, 0, plotW * (mode === 'flow' ? 0.16 : 0.2), y); }
    }
    if (on.zones && cat === 'linear' && tf !== '1s') {
      const z = Calc.liqZones(candles.slice(-500)), max = Math.max(1, ...z.map(x => x.w)), half = candles.at(-1).c * 0.0015;
      for (const x of z) bar(x.price - half, x.price + half, plotW * (1 - x.w / max * 0.18), x.w / max * plotW * 0.18, x.side === 'long' ? 'rgba(8,153,129,.35)' : 'rgba(242,54,69,.35)');
    }
    if (on.ob) orderBlocks(g, plotW, y);
    if (mode === 'flow') footprint(g, plotW, plotH, y);
    if (mode === 'flow' && on.vwap) {
      g.strokeStyle = '#f0b90b'; g.lineWidth = 2; g.beginPath();
      let pen = false, prev = null;
      const range = chart.timeScale().getVisibleLogicalRange(), vw = vwapNow();
      for (let i = Math.max(0, Math.floor(range?.from ?? 0)); i <= Math.min(candles.length - 1, Math.ceil(range?.to ?? 0)); i++) {
        const x = chart.timeScale().timeToCoordinate(local(candles[i].t)), py = y(vw[i].v), period = Calc.anchorStart(candles[i].t, tf);
        if (x == null || py == null || vw[i].partial) { pen = false; continue; }
        g[pen && period === prev ? 'lineTo' : 'moveTo'](x, py); pen = true; prev = period;
      }
      g.stroke(); g.lineWidth = 1;
    }
    if (on.bubbles) {
      // one bubble per candle, price row and side, so the chart stays readable
      const min = +el('minTrade').value, groups = new Map(), step = candles.at(-1).c * 0.0005;
      let i = 0;
      for (const t of FlowData.big) {
        if (t.t < candles[0].t) continue;
        if (t.usd < min || (on.inst && (t.block || t.usd >= largeFrom()))) continue;   // drawn as diamonds
        while (i < candles.length - 1 && candles[i + 1].t <= t.t) i++;
        while (i > 0 && candles[i].t > t.t) i--;
        const k = `${i}|${Math.floor(t.p / step)}|${t.buy}`, cur = groups.get(k) || { i, p: t.p, buy: t.buy, usd: 0 };
        cur.usd += t.usd; groups.set(k, cur);
      }
      const biggest = new Map();
      for (const b of groups.values()) biggest.set(b.i, Math.max(b.usd, biggest.get(b.i) || 0));
      for (const b of groups.values()) {
        let x = chart.timeScale().timeToCoordinate(local(candles[b.i].t));
        const py = y(b.p);
        if (x == null || py == null) continue;
        if (mode === 'flow') x -= spacing() * 0.43;                        // on the candle, clear of the numbers
        const radius = mode === 'flow' ? Math.min(11, Math.max(3, spacing() * 0.14), 3 + Math.sqrt(b.usd / min)) : Math.min(22, 3 + Math.sqrt(b.usd / min) * 2);
        g.beginPath(); g.arc(x, py, radius, 0, 7);
        g.fillStyle = b.buy ? 'rgba(8,153,129,.45)' : 'rgba(242,54,69,.45)'; g.fill();
        g.strokeStyle = b.buy ? '#089981' : '#f23645'; g.stroke();
        if (b.usd >= min * 2 && b.usd === biggest.get(b.i) && (mode !== 'flow' || spacing() >= 36)) label(g, money(b.usd), x, mode === 'flow' ? y(candles[b.i].h) - 16 : py - radius - 3, '#fff', 'center');
      }
    }
    if (on.inst) largeTrades(g, y);
    g.restore();
    countdownTag(g, plotW, plotH, w, y);
  }

  // time left in the newest candle, under the current price on the price scale
  function countdownTag(g, plotW, plotH, w, y) {
    const left = timeLeft(), c = candles.at(-1), py = y(c.c);
    if (!left || py == null || py < 0 || py > plotH - 28) return;
    g.fillStyle = c.c >= c.o ? '#089981' : '#f23645'; g.fillRect(plotW + 1, py + 10, w - plotW - 1, 17);
    g.font = '11px system-ui'; g.textAlign = 'center'; g.fillStyle = '#fff';
    g.fillText(left, plotW + (w - plotW) / 2, py + 22);
  }

  // date, clock and the day's range under the chart
  function footer() {
    const now = serverNow(), d = new Date(local(now) * 1000), offset = -new Date(now).getTimezoneOffset() / 60;
    const left = timeLeft(), high = +ticker.highPrice24h, low = +ticker.lowPrice24h, turnover = +ticker.turnover24h;
    const clock = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
    el('foot').innerHTML = [`<b>${dayText(d)} ${d.getUTCFullYear()}</b>`, `${clock} <i>UTC${offset >= 0 ? '+' : ''}${offset}</i>`,
      left && `<i>Candle closes in</i> <b>${left}</b>`, high && low && `<i>24h high</i> ${fp(high)} <i>low</i> ${fp(low)}`,
      turnover && `<i>24h volume</i> ${money(turnover)}`].filter(Boolean).map(x => `<span>${x}</span>`).join('');
  }

  function orderBlocks(g, plotW, y) {
    const cs = candles.slice(-500);
    for (const b of Calc.orderBlocks(cs, 1)) {
      const x = Math.max(0, chart.timeScale().timeToCoordinate(local(b.t)) ?? 0), top = y(b.hi), bottom = y(b.lo);
      if (top == null || bottom == null || x >= plotW) continue;
      const rgb = b.bull ? '8,153,129' : '242,54,69';
      g.fillStyle = `rgba(${rgb},${b.tested ? 0.09 : 0.18})`; g.fillRect(x, top, plotW - x, Math.max(2, bottom - top));
      g.strokeStyle = `rgba(${rgb},.7)`; g.strokeRect(x + 0.5, top + 0.5, plotW - x, Math.max(2, bottom - top));
      label(g, `${b.bull ? 'Bull' : 'Bear'} OB${b.tested ? ' (tested)' : ''}`, x + 4, b.bull ? bottom - 3 : top + 11, `rgb(${b.bull ? '34,171,148' : '247,82,95'})`, 'left', true);
    }
  }

  // very large orders and Bybit block trades, as diamonds
  const isLarge = t => t.block || t.usd >= largeFrom();
  function largeTrades(g, y) {
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(0, Math.floor(range.from)), to = Math.min(candles.length - 1, Math.ceil(range.to)), groups = new Map();
    for (const t of FlowData.big) {
      if (!isLarge(t) || t.t < candles[0].t) continue;
      const i = candleIndex(t.t);
      if (i < from || i > to) continue;
      const k = `${i}|${t.buy}|${t.block}`, cur = groups.get(k) || { i, buy: t.buy, block: t.block, usd: 0, value: 0 };
      cur.usd += t.usd; cur.value += t.usd * t.p; groups.set(k, cur);
    }
    const labelled = [...groups.values()].sort((a, b) => b.usd - a.usd);
    labelled.forEach((b, n) => {
      const x = chart.timeScale().timeToCoordinate(local(candles[b.i].t)), py = y(b.value / b.usd);
      if (x == null || py == null) return;
      const r = 7;
      g.beginPath(); g.moveTo(x, py - r); g.lineTo(x + r, py); g.lineTo(x, py + r); g.lineTo(x - r, py); g.closePath();
      g.fillStyle = b.block ? '#b06cff' : b.buy ? '#00c8a0' : '#ff3d55'; g.fill();
      g.strokeStyle = '#fff'; g.stroke();
      if (n < 6) label(g, `${b.block ? 'BLOCK ' : ''}${money(b.usd)}`, x + r + 2, py + 3.5, '#fff', 'left', true);
    });
  }

  function largeText() {
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!on.inst || !range || !candles.length) return '';
    const from = candles[Math.max(0, Math.floor(range.from))]?.t, last = Math.ceil(range.to);
    const to = last >= candles.length - 1 ? Infinity : candles[last + 1]?.t ?? Infinity;
    let buy = 0, sell = 0, blocks = 0;
    for (const t of FlowData.big) if (isLarge(t) && t.t >= from && t.t < to) { if (t.block) blocks += t.usd; else if (t.buy) buy += t.usd; else sell += t.usd; }
    if (!buy && !sell && !blocks) return '';          // no empty line on small screens
    return `<br>Large ${money(largeFrom())}+ on screen: <i style="color:#089981">buy ${money(buy)}</i> <i style="color:#f23645">sell ${money(sell)}</i>${blocks ? ` <span style="color:#b06cff">block ${money(blocks)}</span>` : ''}`;
  }

  const spacing = () => chart.timeScale().options().barSpacing;
  const short = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + 'k' : v.toFixed(0);
  const label = (g, s, x, y, color, align = 'left', bold) => { g.font = `${bold ? 'bold ' : ''}10px system-ui`; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); };
  const endOf = i => candles[i + 1]?.t ?? Infinity;

  // smaller candles used to estimate the profile inside candles that had no trades collected
  const LOWER = { 3: '1', 5: '1', 15: '1', 30: '1', 60: '5', 120: '5', 240: '5', 360: '60', 720: '60', D: '60', W: 'D', M: 'D' };
  let small = [], smallKey = '', smallAt = 0;
  function loadSmall() {
    const low = LOWER[tf], key = `${cat}|${symbol}|${tf}`;
    if (key !== smallKey) { smallKey = key; small = []; smallAt = 0; }
    if (!low || Date.now() - smallAt < 60000) return;
    smallAt = Date.now();
    klinePage(symbol, low).then(k => { if (key === smallKey) { small = k; overlay(); } }).catch(() => {});
  }
  // the smaller candles inside candle i, only if they cover it from its start
  function partsOf(i) {
    const from = candles[i].t, to = endOf(i);
    if (!small.length || small[0].t > from) return [];
    let a = 0, b = small.length;
    while (a < b) { const m = (a + b) >> 1; if (small[m].t < from) a = m + 1; else b = m; }
    const out = [];
    while (a < small.length && small[a].t < to) out.push(small[a++]);
    return out;
  }

  // price rows of at least 13 pixels, as multiples of the collected price step
  function rowSize(y) {
    const px = candles.at(-1).c, fine = FlowData.fine || Calc.niceStep(px * 0.00002);
    const a = y(px), b = y(px + fine * 100);
    if (a == null || b == null || a === b) return null;
    const need = 13 / (Math.abs(a - b) / 100);
    const mult = need <= 1 ? 1 : Math.round(Calc.niceStep(need));
    return { fine, mult, step: fine * mult };
  }
  const group = (cells, mult) => {
    const rows = new Map();
    for (const [k, [s, b]] of cells) {
      const r = Math.floor(k / mult), c = rows.get(r) || [0, 0];
      c[0] += s; c[1] += b; rows.set(r, c);
    }
    return rows;
  };

  // each candle with its own order flow and the biggest resting orders seen while it formed
  function footprint(g, plotW, plotH, y) {
    // detail follows the zoom: sell x buy, then one net number per price, then bars, then the strip only
    const bw = spacing(), size = rowSize(y), numbers = bw >= 64, net = !numbers && bw >= 36;
    const strip = [];
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    for (let i = Math.max(0, Math.floor(range.from)); i <= Math.min(candles.length - 1, Math.ceil(range.to)); i++) {
      const c = candles[i], x = chart.timeScale().timeToCoordinate(local(c.t));
      if (x == null) continue;
      const f = flowAt(i), col = c.c >= c.o ? '#089981' : '#f23645';
      // real trades where collected, otherwise the estimate from smaller candles
      const live = f && f.cells.size && size ? group(f.cells, size.mult) : null;
      const est = !live && size ? Calc.rangeProfile(partsOf(i), size.step) : null;
      const rows = live || (est?.size ? new Map([...est].map(([r, v]) => [r, [v, 0]])) : null);
      const filled = rows && bw >= 9;
      const cx = filled ? x - bw * 0.43 : x, body = filled ? Math.max(6, bw * 0.08) : Math.max(1, bw * 0.6);
      g.fillStyle = col;
      g.fillRect(cx - 0.5, y(c.h), 1, Math.max(1, y(c.l) - y(c.h)));
      g.fillRect(cx - body / 2, y(Math.max(c.o, c.c)), body, Math.max(1, Math.abs(y(c.o) - y(c.c))));
      const left = x - bw * 0.37, width = bw * 0.83;
      if (filled) {
        // the candle's own volume profile: bar length = volume traded at that price
        const totals = [...rows.values()].map(v => v[0] + v[1]), max = Math.max(1e-9, ...totals), sum = totals.reduce((a, b) => a + b, 0);
        for (const [r, [sell, buy]] of rows) {
          const top = y((r + 1) * size.step), bottom = y(r * size.step);
          if (top == null || bottom == null) continue;
          const h = Math.max(1, bottom - top - 1), total = sell + buy, len = width * total / max;
          g.fillStyle = 'rgba(120,123,134,.12)'; g.fillRect(left, top, width, h);
          if (live) {
            const sellLen = len * sell / (total || 1);
            g.fillStyle = 'rgba(242,54,69,.60)'; g.fillRect(left, top, sellLen, h);
            g.fillStyle = 'rgba(8,153,129,.60)'; g.fillRect(left + sellLen, top, len - sellLen, h);
          } else { g.fillStyle = 'rgba(91,129,200,.45)'; g.fillRect(left, top, len, h); }
          if (total === max) { g.strokeStyle = '#f0b90b'; g.strokeRect(left + 0.5, top + 0.5, width - 1, h - 1); }
          if (numbers && h >= 9) {
            const hot = live && total > max * 0.25 && Math.max(sell, buy) >= 3 * Math.min(sell, buy);
            label(g, live ? `${short(sell)} × ${short(buy)}` : short(total), left + width / 2, top + h / 2 + 3.5, hot ? '#ffd54f' : '#e6edf3', 'center', hot);
          }
          else if (net && h >= 9) label(g, live ? `${buy >= sell ? '+' : '-'}${short(Math.abs(buy - sell))}` : short(total), left + width / 2, top + h / 2 + 3.5, '#e6edf3', 'center');
        }
        if (bw >= 44 && !live) label(g, `est. ${short(sum)}`, x, plotH - STRIP - 4, '#7f9bd1', 'center');
      }
      strip.push(f?.cells.size ? { x, delta: f.delta, partial: f.partial } : { x, vol: c.q });
      if (!f) continue;
      if (on.walls) for (const [wall, color] of [[f.bid, '#00e5a8'], [f.ask, '#ff5c6c']]) {
        if (!wall) continue;
        const wy = y(wall.p);
        if (wy == null) continue;
        g.fillStyle = color; g.fillRect(x - bw * 0.45, wy - 1.5, bw * 0.9, 3);
        if (numbers && (wall.p > c.h || wall.p < c.l)) label(g, money(wall.usd), x + bw * 0.45, wy - 4, color, 'right', true);
      }
      if (bw >= 44 && f.cells.size) label(g, `Δ ${f.delta >= 0 ? '+' : '-'}${short(Math.abs(f.delta))}${f.partial ? '*' : ''}`, x, plotH - STRIP - 4, f.delta >= 0 ? '#22ab94' : '#f7525f', 'center', true);
    }
    ladder(g, plotW, y, bw, size);
    drawStrip(g, plotW, plotH, bw, strip);
  }

  // Who was stronger in each candle. Readable at any zoom level.
  const STRIP = 44;
  function drawStrip(g, plotW, plotH, bw, strip) {
    const mid = plotH - STRIP / 2, width = Math.max(1, bw * 0.7);
    g.fillStyle = 'rgba(19,23,34,.92)'; g.fillRect(0, plotH - STRIP, plotW, STRIP);
    g.fillStyle = '#363a45'; g.fillRect(0, plotH - STRIP, plotW, 1); g.fillRect(0, mid, plotW, 1);
    const maxDelta = Math.max(1, ...strip.map(s => Math.abs(s.delta || 0))), maxVol = Math.max(1, ...strip.map(s => s.vol || 0));
    for (const s of strip) {
      if (s.delta == null) {                       // no trades collected: total volume only, in grey
        const h = (s.vol || 0) / maxVol * (STRIP / 2 - 3);
        g.fillStyle = 'rgba(120,123,134,.35)'; g.fillRect(s.x - width / 2, plotH - h, width, h);
        continue;
      }
      const h = Math.max(2, Math.abs(s.delta) / maxDelta * (STRIP / 2 - 3));
      g.fillStyle = s.delta >= 0 ? '#22ab94' : '#f7525f';
      g.globalAlpha = s.partial ? 0.6 : 1;
      g.fillRect(s.x - width / 2, s.delta >= 0 ? mid - h : mid + 1, width, h);
      g.globalAlpha = 1;
    }
    for (const [text, at, color] of [['Buyers stronger ▲', plotH - STRIP + 12, '#22ab94'], ['Sellers stronger ▼', plotH - 5, '#f7525f']]) {
      g.font = 'bold 10px system-ui';
      g.fillStyle = 'rgba(19,23,34,.9)'; g.fillRect(2, at - 10, g.measureText(text).width + 8, 13);
      label(g, text, 6, at, color, 'left', true);
    }
  }

  // orders waiting right now, beside the newest candle
  function ladder(g, plotW, y, bw, size) {
    const x = chart.timeScale().timeToCoordinate(local(candles.at(-1).t));
    if (!on.walls || !size || x == null) return;
    const left = x + bw * 0.55, width = Math.min(plotW - left - 2, bw * 1.5);
    if (width < 20) return;
    const rows = new Map();
    for (const [side, buy] of [[book.b, 1], [book.a, 0]]) for (const [p, q] of side) {
      const r = Math.floor(p / size.step), c = rows.get(r) || { usd: 0, buy };
      c.usd += p * q; rows.set(r, c);
    }
    const shown = [...rows].filter(([r]) => { const py = y(r * size.step); return py != null && py > el('legend').offsetHeight + 14 && py < chart.panes()[0].getHeight(); });
    const max = Math.max(1, ...shown.map(([, v]) => v.usd));
    for (const [r, v] of shown) {
      const top = y((r + 1) * size.step), h = Math.max(1, y(r * size.step) - top - 1);
      g.fillStyle = v.buy ? 'rgba(0,229,168,.35)' : 'rgba(255,92,108,.35)';
      g.fillRect(left, top, width * v.usd / max, h);
      if (v.usd > max * 0.45 && h >= 9) label(g, short(v.usd), left + 2, top + h / 2 + 3.5, '#fff');
    }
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
      O <i style="color:${col}">${fp(c.o)}</i> H <i style="color:${col}">${fp(c.h)}</i> L <i style="color:${col}">${fp(c.l)}</i> C <i style="color:${col}">${fp(c.c)} (${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%)</i><br>${parts.join(' ')}${profileText()}${flowText(i)}${screenText()}${largeText()}${pulledText()}`;
    fitLegend();
  }

  function profileText() {
    const row = (name, p, colors) => `<br><b>${name}</b> ${[['VAH', p.vah, colors[0]], ['POC', p.poc, colors[1]], ['VAL', p.val, colors[0]]]
      .map(([k, v, c]) => `<span style="color:${c};white-space:nowrap">${k} ${fp(v)}</span>`).join(' · ')}`;
    const p = on.profile && visibleProfile(), y = on.prior && priorProfile(), list = p && sessionList();
    let out = '';
    if (p) out = forming() ? '<br><b>Today</b> <span style="color:#f0b90b">new day, levels ready after 1 hour</span>'
      : row(list ? `Today${list.at(-1).partial ? ' (part)' : ''}` : 'On screen', p, ['#6f9bff', '#ff8c42']);
    if (y) out += row('Yesterday', y, ['#aab0bd', '#aab0bd']);
    // one plain sentence: where is price against the levels to watch?
    const ref = p && !forming() ? p : y, price = candles.at(-1).c;
    if (ref) out += `<br>Price is <b>${price > ref.vah ? 'ABOVE' : price < ref.val ? 'BELOW' : 'INSIDE'}</b> ${ref === y ? 'yesterday’s' : 'today’s'} value area`;
    return out;
  }

  // shows at a glance which live feeds are actually arriving
  function feeds() {
    const live = Date.now() - lastMsg < 5000;
    el('feeds').innerHTML = [['Candles', candles.length], ['Live price', live && candles.length], ['Trades', live && seconds.size], ['Order book', live && book.b.size], ['Saving', FlowData.saving]]
      .map(([n, ok]) => `<span class="${ok ? 'ok' : 'no'}">${ok ? '●' : '✕'} ${n}</span>`).join('');
  }

  function screenText() {
    const range = chart.timeScale().getVisibleLogicalRange();
    if (mode !== 'flow' || !range) return '';
    let buy = 0, sell = 0, n = 0;
    for (let i = Math.max(0, Math.floor(range.from)); i <= Math.min(candles.length - 1, Math.ceil(range.to)); i++) {
      const f = flowAt(i);
      if (f?.cells.size) { buy += f.buy; sell += f.sell; n++; }
    }
    if (!n) return '<br><b>On screen: no trades recorded yet</b>';
    const share = buy / (buy + sell), who = share > 0.55 ? 'Buyers stronger' : share < 0.45 ? 'Sellers stronger' : 'Balanced';
    return `<br><b style="color:${share > 0.55 ? '#22ab94' : share < 0.45 ? '#f7525f' : '#d1d4dc'}">${who}: ${(share * 100).toFixed(0)}% buying</b> (${n} recorded candle${n > 1 ? 's' : ''} on screen)`;
  }

  function flowText(i) {
    if (mode !== 'flow') return '';
    const f = flowAt(i);
    if (!f) return partsOf(i).length ? `<br>Profile estimated from ${TFS.find(t => t[0] === LOWER[tf])[1]} candles. Buy and sell split not available for past candles.`
      : tf === '1' ? '<br>No past profile on 1m. Choose 5m or higher to fill older candles.' : '<br>No profile data this far back.';
    return `<br>Buy <i style="color:#089981">${money(f.buy)}</i> Sell <i style="color:#f23645">${money(f.sell)}</i> Δ <i style="color:${f.delta >= 0 ? '#089981' : '#f23645'}">${money(f.delta)}</i>${f.partial ? ' · * part of this candle' : ''}`;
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
    if (tf === '1s') candles = FlowData.seconds();
    if (!chart) create();
    build();
    feeds(); footer();
    const key = `${cat}|${symbol}|${tf}|${Calc.start}|${candles[0]?.t}|${tf === '1s' ? FlowData.version : ''}|${builtKey}`;
    if (!candles.length) {
      if (dataKey) { dataKey = ''; candle.setData([]); Object.values(series).forEach(s => s.setData([])); markers.setMarkers([]); }
      lines.forEach(l => candle.removePriceLine(l)); lines = []; lineKey = '';
      legend(); return overlay();
    }
    const d = dp(candles.at(-1).c);
    candle.applyOptions({ priceFormat: { type: 'price', precision: d, minMove: 10 ** -d } });
    const bars = candles.map(c => ({ time: local(c.t), open: c.o, high: c.h, low: c.l, close: c.c })), vals = values();
    const fresh = key !== dataKey;
    if (fresh) {
      candle.setData(bars);
      chart.timeScale().applyOptions({ secondsVisible: tf === '1s' });
      for (const [k, s] of Object.entries(series)) s.setData(vals[k] || []);
      chart.timeScale().resetTimeScale(); chart.priceScale('right').applyOptions({ autoScale: true });
      if (mode === 'flow') chart.timeScale().applyOptions({ barSpacing: el('tv').clientWidth < 700 ? 74 : 104, rightOffset: 2 });
      else {
        const wide = el('tv').clientWidth, spacingPx = wide < 700 ? 6 : 9;
        chart.timeScale().applyOptions({ barSpacing: spacingPx, rightOffset: 8 });
      }
      chart.timeScale().scrollToRealTime();
      dataKey = key;
    } else {
      // update only the last bars so your scroll and zoom stay put
      const last = candle.data().at(-1)?.time;
      for (const k of ['delta', 'cvd']) series[k]?.setData(vals[k]);      // older candles can change
      for (const b of bars.slice(-120)) if (b.time >= last) candle.update(b);
      for (const [k, s] of Object.entries(series)) if (k !== 'delta' && k !== 'cvd') for (const p of (vals[k] || []).slice(-120)) if (p.time >= last) s.update(p);
    }
    if (mode === 'flow') loadSmall();
    priceLines(); markLiquidations(); legend(); overlay();
  }
  return { draw, beep, forming, yesterday: () => candles.length ? priorProfile() : null, levels: () => candles.length ? alertLevels() : [], profile: () => chart && candles.length ? todayLevels() : null };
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
