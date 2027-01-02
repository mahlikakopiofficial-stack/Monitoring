const TFS = [['1s','1s'],['1','1m'],['3','3m'],['5','5m'],['15','15m'],['30','30m'],['60','1h'],['120','2h'],['240','4h'],['360','6h'],['720','12h'],['D','1D'],['W','1W'],['M','1M']];
const UP = '#2ebd85', DOWN = '#f6465d', DIM = '#8b949e', GOLD = '#f0b90b', BLUE = '#58a6ff';
const $ = id => document.getElementById(id);
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };

let cat = store('cat') === 'spot' ? 'spot' : 'linear';    // perpetuals or spot
let symbol = store('symbol') || 'BTCUSDT', tf = store('tf') || '15';
// VWAP, volume profile, key levels and CVD all restart at the same time each day (New York)
const setDayStart = () => { const s = +(store('profileStart') ?? 570); Calc.start = s < 0 ? 570 : s; };
setDayStart();
let candles = [];
let book, trades, seconds, heat, liqs, ticker, mtf, ws, session = 0, lastMsg = 0;
let startedAt = Date.now();

function reset() {
  book = { b: new Map(), a: new Map() };
  trades = []; seconds = new Map(); heat = []; liqs = []; ticker = {}; mtf = {}; candles = [];
  startedAt = Date.now();
  FlowData.reset();
  liqs = FlowData.liqs;
}

/* ---------- formatting ---------- */
let assets = new Map(), market = [], sortKey = 'turnover24h', sortDir = -1, favs = new Set();
try { favs = new Set(JSON.parse(store('favs') || '[]')); } catch {}
const dp = p => assets.get(symbol)?.dp ?? autoDp(p);
const autoDp = p => p >= 1000 ? 1 : p >= 100 ? 2 : p >= 1 ? 4 : p >= 0.01 ? 6 : 8;
const fp = p => p == null || !isFinite(p) ? '–' : p.toFixed(dp(p));
const money = x => { const a = Math.abs(x), s = x < 0 ? '-' : '';
  return s + '$' + (a >= 1e9 ? (a/1e9).toFixed(2)+'B' : a >= 1e6 ? (a/1e6).toFixed(2)+'M' : a >= 1e3 ? (a/1e3).toFixed(1)+'k' : a.toFixed(0)); };
const clock = t => new Date(t).toLocaleTimeString([], { hour12: false });

/* ---------- data ---------- */
const LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
// hosted pages have no proxy, so ask Bybit directly; bytick.com is Bybit's second official domain
const HOSTS = LOCAL ? ['api/v5/market/'] : ['https://api.bybit.com/v5/market/', 'https://api.bytick.com/v5/market/'];
let host = 0;

async function get(path) {
  let problem;
  for (let n = 0; n < HOSTS.length; n++) {
    const i = (host + n) % HOSTS.length;
    try {
      const r = await fetch(HOSTS[i] + path, { signal: AbortSignal.timeout?.(12000) });
      if (!r.ok) throw new Error('Bybit request failed (' + r.status + ')');
      const j = await r.json();
      if (j.retCode !== 0) throw new Error(j.retMsg);
      host = i;
      return j.result;
    } catch (e) { problem = e; }
  }
  throw problem;
}
const toCandle = k => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], q: +k[6] });
const klinePage = async (s, i, end) => (await get(`kline?category=${cat}&symbol=${s}&interval=${i}&limit=1000${end ? '&end=' + end : ''}`)).list.map(toCandle).reverse();
// 1m needs two pages: a full UTC day is 1440 candles and VWAP starts at 00:00.
async function klines(s, i) {
  const c = await klinePage(s, i);
  if (i !== '1' || c.length !== 1000) return c;
  // the chart needs strictly increasing times, so keep only candles older than the first page
  return [...(await klinePage(s, i, c[0].t - 1)).filter(k => k.t < c[0].t), ...c];
}

function showError(msg) { $('error').hidden = !msg; $('error').textContent = msg || ''; }

// 1s candles come from recorded trades; their VWAP is the day's VWAP from 1m candles
let dayVwap = new Map(), dayLast = null;
async function loadDayVwap(mine) {
  const s = symbol, cs = await klines(s, '1'), v = Calc.vwap(cs, '1');
  if (mine !== session || s !== symbol) return;
  dayVwap = new Map(cs.map((c, i) => [c.t, v[i]]));
  dayLast = v.at(-1) || null;
}
function vwapNow() {
  if (tf !== '1s') return Calc.vwap(candles, tf);
  return candles.map(c => dayVwap.get(c.t - c.t % 60000) || (dayLast && c.t > Date.now() - 120000 ? dayLast : { v: c.c, sd: 0, partial: true }));
}

let request = 0;
async function loadCandles(mine) {
  const id = ++request;
  if (tf === '1s') {
    candles = FlowData.seconds(); showError('');
    return loadDayVwap(mine).catch(() => {});
  }
  try {
    const c = await klines(symbol, tf);
    if (mine !== session || id !== request) return;
    if (!c.length) throw new Error('no candles returned');
    candles = c; showError('');
  } catch (e) {
    if (mine === session && id === request) setTimeout(() => { if (mine === session && id === request) loadCandles(mine); }, 5000);
    if (mine === session) showError(`Could not load ${symbol}: ${e.message}. Check the symbol, your internet, and (on a laptop) that the start window is still open. Trying again every 5 seconds.`);
  }
}

async function loadMtf(mine) {
  for (const [i] of TFS) {
    if (i === '1s') continue;
    try {
      const c = await klines(symbol, i);
      if (mine !== session) return;
      if (!c.length) continue;
      const last = c[c.length - 1], w = Calc.vwap(c, i).pop(), closes = c.map(x => x.c);
      const p = Calc.profile(c.slice(-120));
      mtf[i] = { vwap: last.c >= w.v, partial: w.partial, ema: c.length >= 50 ? Calc.ema(closes, 20).pop() >= Calc.ema(closes, 50).pop() : null, poc: last.c >= p.poc };
    } catch { if (mine !== session) return; continue; }
    drawMtf();
    await new Promise(r => setTimeout(r, 150));   // stay well inside rate limits
  }
}

function setTf(next) {
  if (next === tf) return;
  const send = (op, t) => t !== '1s' && ws.readyState === 1 && ws.send(JSON.stringify({ op, args: [`kline.${t}.${symbol}`] }));
  send('unsubscribe', tf); tf = next; send('subscribe', tf);
  store('tf', tf); candles = []; markTf(); loadCandles(session);
}
const markTf = () => [...$('tfs').children].forEach(b => b.classList.toggle('on', b.dataset.tf === tf));

let walls = { b: new Map(), a: new Map(), pulled: null };
const newWalls = () => walls = { b: new Map(), a: new Map(), pulled: null };
let openedAt = 0, clockSkew = 0;          // Bybit's clock minus this device's clock
function connect(mine) {
  ws = new WebSocket('wss://stream.bybit.com/v5/public/' + cat);
  const sock = ws;
  let ping;
  sock.onopen = () => {
    openedAt = Date.now();
    const args = [`orderbook.1000.${symbol}`, `publicTrade.${symbol}`, `tickers.${symbol}`];
    if (tf !== '1s') args.push(`kline.${tf}.${symbol}`);
    if (cat === 'linear') args.push(`allLiquidation.${symbol}`);
    sock.send(JSON.stringify({ op: 'subscribe', args }));
    get(`recent-trade?category=${cat}&symbol=${symbol}&limit=${cat === 'spot' ? 60 : 1000}`).then(r => {
      if (mine === session) FlowData.backfill(r.list.map(x => ({ t: +x.time, p: +x.price, v: +x.size, buy: x.side === 'Buy', block: x.isBlockTrade === true })).sort((a, b) => a.t - b.t));
    }).catch(() => {});
    ping = setInterval(() => sock.send('{"op":"ping"}'), 20000);
  };
  sock.onmessage = e => {
    if (mine !== session || sock !== ws) return;
    const m = JSON.parse(e.data);
    if (m.success === false) return showError('Bybit refused the subscription: ' + m.ret_msg);
    if (!m.topic) return;
    lastMsg = Date.now();
    if (m.ts) clockSkew = m.ts - lastMsg;
    if (m.topic.startsWith('orderbook')) Calc.applyBook(book, m.type, m.data);
    else if (m.topic.startsWith('publicTrade')) { m.data.forEach(addTrade); FlowData.live(m.data.map(x => ({ t: +x.T, p: +x.p, v: +x.v, buy: x.S === 'Buy', block: x.BT === true }))); }
    else if (m.topic.startsWith('tickers')) Object.assign(ticker, m.data);
    else if (m.topic.startsWith('allLiquidation')) for (const x of m.data) {
      FlowData.liq({ t: x.T, long: x.S === 'Buy', p: +x.p, usd: +x.v * +x.p });
    }
    else if (m.topic === `kline.${tf}.${symbol}`) for (const k of m.data) {
      const c = { t: k.start, o: +k.open, h: +k.high, l: +k.low, c: +k.close, v: +k.volume, q: +k.turnover };
      const last = candles[candles.length - 1];
      if (!last) continue;
      if (c.t === last.t) candles[candles.length - 1] = c; else if (c.t > last.t) candles.push(c);
    }
  };
  sock.onclose = () => {
    clearInterval(ping);
    if (mine === session) FlowData.gap();
    if (mine === session && sock === ws) setTimeout(() => {
      if (mine !== session || sock !== ws) return;
      book = { b: new Map(), a: new Map() };
      newWalls();                       // age cannot be checked across a disconnect
      connect(mine); loadCandles(mine);             // refill the gap
    }, 2000);
  };
}

function addTrade(x) {
  const t = +x.T, p = +x.p, usd = p * +x.v, buy = x.S === 'Buy';
  const s = Math.floor(t / 1000);
  const b = seconds.get(s) || { buy: 0, sell: 0 };
  b[buy ? 'buy' : 'sell'] += usd; seconds.set(s, b);
  window.Pro?.trade(t, p, usd, buy);
  const wall = walls[buy ? 'a' : 'b'].get(p);          // a market buy eats a sell wall
  if (wall) wall.traded += usd;
  if (usd >= 1000) trades.push({ t, p, usd, buy });
}

function start() {
  const mine = ++session;
  if (ws) ws.close();
  FlowData.save();
  reset(); newWalls(); store('symbol', symbol); store('tf', tf);
  FlowData.open(cat + '|' + symbol).then(() => { if (mine === session) drawChart(); });
  $('symbol').value = symbol;
  markTf(); showError('');
  drawMtf();
  window.Pro?.reset();
  $('trade').href = 'https://www.bybit.com/trade/' + (cat === 'spot' ? 'spot/' + symbol.replace(/(USDT|USDC)$/, '/$1') : 'usdt/' + encodeURIComponent(symbol));
  loadCandles(mine).then(() => loadMtf(mine));
  connect(mine);
}

/* ---------- all assets ---------- */
async function loadAssets() {
  const c = cat;
  try {
    let cursor = '', found = new Map();
    do {
      const r = await get(`instruments-info?category=${c}&limit=1000` + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      for (const x of r.list)
        if (x.status === 'Trading' && (c === 'spot' ? /^(USDT|USDC)$/.test(x.quoteCoin) : x.contractType === 'LinearPerpetual'))
          found.set(x.symbol, { dp: (x.priceFilter.tickSize.split('.')[1] || '').length });
      cursor = r.nextPageCursor;
    } while (cursor);
    if (c !== cat) return;
    assets = found;
    if (!assets.has(symbol)) openSymbol('BTCUSDT'); else drawMarket();
    $('symbols').innerHTML = [...assets.keys()].sort().map(s => `<option value="${s}">`).join('');
  } catch { setTimeout(loadAssets, 10000); }
}

async function loadMarket() {
  if (document.hidden) return;
  const c = cat;
  try { const list = (await get('tickers?category=' + c)).list; if (c !== cat) return; market = list; drawMarket(); }
  catch { if (!market.length) $('market').innerHTML = '<tr><td colspan="6">Could not load the asset list. Retrying…</td></tr>'; }
}

function drawMarket() {
  if (!market.length) return;
  drawWatch();
  const q = $('search').value.trim().toUpperCase();
  const val = x => sortKey === 'symbol' ? x.symbol : +x[sortKey] || 0;
  const rows = market
    .filter(x => assets.has(x.symbol) && x.symbol.includes(q) && (!$('favOnly').checked || favs.has(x.symbol)))
    .sort((a, b) => favs.has(b.symbol) - favs.has(a.symbol) || (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sortDir);
  $('count').textContent = `${rows.length} shown`;
  $('market').innerHTML = rows.map(x => {
    const c = +x.price24hPcnt * 100;
    return `<tr data-s="${x.symbol}" class="${x.symbol === symbol ? 'sel' : ''}"><td><button class="star" aria-label="Favourite">${favs.has(x.symbol) ? '★' : '☆'}</button> <b>${x.symbol}</b></td>
      <td>${(+x.lastPrice).toFixed(assets.get(x.symbol)?.dp ?? autoDp(+x.lastPrice))}</td>
      <td class="${c >= 0 ? 'up-t' : 'down-t'}">${c.toFixed(2)}%</td>
      <td>${money(+x.turnover24h)}</td><td>${x.fundingRate ? (x.fundingRate * 100).toFixed(4) + '%' : '–'}</td><td>${x.openInterestValue ? money(+x.openInterestValue) : '–'}</td></tr>`;
  }).join('') || '<tr><td colspan="6">No match</td></tr>';
}

function switchMarket(next) {
  cat = next; store('cat', cat);
  assets = new Map(); market = [];
  $('market').innerHTML = ''; $('symbols').innerHTML = '';
  start(); loadAssets(); loadMarket();
}

function openSymbol(s) {
  s = s.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (assets.size && !assets.has(s) && assets.has(s + 'USDT')) s += 'USDT';   // "btc" works too
  if (!s || (assets.size && !assets.has(s))) {
    $('symbol').value = symbol;
    return showError(`"${s}" is not listed in this Bybit market. Pick one from the asset list.`);
  }
  symbol = s; start(); drawMarket();
}

/* ---------- drawing helpers ---------- */
function ctx2d(id) {
  const c = $(id), r = window.devicePixelRatio || 1, w = c.clientWidth, h = +c.getAttribute('data-h') || (c.setAttribute('data-h', c.height), c.height);
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); c.style.height = h + 'px'; }
  const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); g.font = '11px system-ui';
  return { g, w, h };
}
const rect = (g, x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
const text = (g, s, x, y, col = DIM, align = 'left') => { g.fillStyle = col; g.textAlign = align; g.fillText(s, x, y); };
const line = (g, x1, y1, x2, y2, col, dash = []) => { g.strokeStyle = col; g.setLineDash(dash); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]); };

function mid() {
  if (!book.b.size || !book.a.size) return null;
  let bid = -Infinity, ask = Infinity;
  for (const p of book.b.keys()) if (p > bid) bid = p;
  for (const p of book.a.keys()) if (p < ask) ask = p;
  return (bid + ask) / 2;
}

/* ---------- panels ---------- */
function sampleHeat() {
  const m = mid();
  if (m == null) return;
  Calc.trackWalls(walls, book, m, Date.now());
  for (const [name, side] of [['bid', book.b], ['ask', book.a]]) {       // biggest wall within 1%
    let price = 0, usd = 0;
    for (const [p, q] of side) if (p * q > usd && Math.abs(p / m - 1) <= 0.01) { price = p; usd = p * q; }
    if (usd) FlowData.wall(name, price, usd);
  }
  heat.push({ t: Date.now(), m, levels: [...book.b, ...book.a].map(([p, s]) => [p, p * s]) });
  if (heat.length > 600) heat.shift();                    // about 10 minutes
  const cut = Date.now() - 600000;
  trades = trades.filter(t => t.t >= cut);
  for (const s of seconds.keys()) if (s < Date.now() / 1000 - 14400) seconds.delete(s);
}

function drawHeat() {
  const { g, w, h } = ctx2d('heat');
  if (!heat.length) return text(g, 'Waiting for the order book…', 10, 20);
  const m = heat[heat.length - 1].m, range = +$('range').value, lo = m * (1 - range), hi = m * (1 + range);
  const span = Math.min(600, Math.max(60, heat.length));          // widens to 10 minutes
  const right = 68, plotW = w - right, rows = 110, rh = h / rows, cw = plotW / span;
  const y = p => (hi - p) / (hi - lo) * h;
  const cols = heat.map(s => {
    const b = new Array(rows).fill(0);
    for (const [p, usd] of s.levels) { const i = Math.floor((hi - p) / (hi - lo) * rows); if (i >= 0 && i < rows) b[i] += usd; }
    return b;
  });
  const all = cols.flat().filter(v => v > 0).sort((a, b) => a - b);
  const top = all[Math.floor(all.length * 0.98)] || 1;
  const x0 = plotW - cols.length * cw;
  cols.forEach((b, i) => b.forEach((v, r) => {
    if (!v) return;
    const k = Math.min(1, v / top);
    rect(g, x0 + i * cw, r * rh, cw + 0.6, rh + 0.6, `hsl(${220 - 175 * k} 90% ${12 + 48 * k}%)`);
  }));
  g.strokeStyle = '#fff'; g.beginPath();
  heat.forEach((s, i) => g[i ? 'lineTo' : 'moveTo'](x0 + i * cw, y(s.m))); g.stroke();
  const min = +$('minTrade').value, t1 = heat[heat.length - 1].t, t0 = t1 - span * 1000;
  for (const t of trades) {
    if (t.usd < min || t.p < lo || t.p > hi) continue;
    const x = (t.t - t0) / (span * 1000) * plotW;
    if (x < 0) continue;
    g.beginPath(); g.arc(Math.min(x, plotW), y(t.p), Math.min(26, 3 + Math.sqrt(t.usd / min) * 2.5), 0, 7);
    g.fillStyle = t.buy ? '#2ebd85aa' : '#f6465daa'; g.fill(); g.strokeStyle = '#fff6'; g.stroke();
  }
  for (let i = 1; i < 6; i++) { const p = lo + (hi - lo) * i / 6; text(g, fp(p), plotW + 5, y(p) + 4); }
  rect(g, plotW, y(m) - 8, right, 16, '#30363d'); text(g, fp(m), plotW + 5, y(m) + 4, '#fff');
  text(g, clock(heat[0].t), Math.max(2, x0), h - 4, '#fff');
}

function drawDepth() {
  const { g, w, h } = ctx2d('depth');
  const m = mid();
  if (m == null) return text(g, 'Waiting for the order book…', 10, 20);
  const range = +$('range').value, lo = m * (1 - range), hi = m * (1 + range), rows = 50, rh = h / rows;
  const b = new Array(rows).fill(0), a = new Array(rows).fill(0);
  const fill = (side, arr) => { for (const [p, s] of side) { const i = Math.floor((hi - p) / (hi - lo) * rows); if (i >= 0 && i < rows) arr[i] += p * s; } };
  fill(book.b, b); fill(book.a, a);
  const max = Math.max(1, ...b, ...a), big = [...b, ...a].sort((x, y) => y - x)[4];
  for (let i = 0; i < rows; i++) for (const [v, col] of [[b[i], UP], [a[i], DOWN]]) {
    if (!v) continue;
    rect(g, 0, i * rh + 1, v / max * (w - 130), rh - 2, v >= big ? col : col + '66');
    if (v >= big) text(g, `${money(v)} @ ${fp(hi - (i + 0.5) / rows * (hi - lo))}`, w - 2, i * rh + rh - 1, col, 'right');
  }
  line(g, 0, h / 2, w, h / 2, '#fff8', [3, 3]);
  const prices = [...book.b.keys(), ...book.a.keys()];
  const reach = Math.min(m - Math.min(...prices), Math.max(...prices) - m) / m * 100;
  $('depthNote').textContent = `book reaches about ±${reach.toFixed(2)}%`;
}

function flowSum(sec) {
  const from = Date.now() / 1000 - sec; let buy = 0, sell = 0;
  for (const [s, v] of seconds) if (s >= from) { buy += v.buy; sell += v.sell; }
  return { buy, sell, delta: buy - sell, share: buy + sell ? buy / (buy + sell) : null };
}

function drawFlow() {
  const { g, w, h } = ctx2d('flow');
  const size = +$('bucket').value, map = new Map();
  for (const [s, v] of seconds) {
    const k = Math.floor(s / size) * size, b = map.get(k) || { buy: 0, sell: 0 };
    b.buy += v.buy; b.sell += v.sell; map.set(k, b);
  }
  const keys = [...map.keys()].sort((a, b) => a - b).slice(-90);
  if (!keys.length) return text(g, 'Waiting for trades…', 10, 20);
  let cvd = 0;
  const rows = keys.map(k => { const d = map.get(k).buy - map.get(k).sell; return { k, d, cvd: cvd += d }; });
  const right = 68, plotW = w - right, bw = plotW / 90, half = h * 0.55;
  const dmax = Math.max(1, ...rows.map(r => Math.abs(r.d))), zero = half / 2;
  rows.forEach((r, i) => { const len = Math.abs(r.d) / dmax * (half / 2 - 4); rect(g, i * bw + 1, r.d >= 0 ? zero - len : zero, bw - 2, len, r.d >= 0 ? UP : DOWN); });
  line(g, 0, zero, plotW, zero, '#444c56'); text(g, 'Delta', plotW + 5, 12); text(g, money(dmax), plotW + 5, 26);
  const cmin = Math.min(0, ...rows.map(r => r.cvd)), cmax = Math.max(0, ...rows.map(r => r.cvd));
  const y = v => h - 14 - (v - cmin) / (cmax - cmin || 1) * (h - half - 24);
  g.strokeStyle = BLUE; g.lineWidth = 2; g.beginPath(); rows.forEach((r, i) => g[i ? 'lineTo' : 'moveTo']((i + 0.5) * bw, y(r.cvd))); g.stroke(); g.lineWidth = 1;
  line(g, 0, y(0), plotW, y(0), '#444c56', [3, 3]);
  text(g, 'CVD', plotW + 5, half + 16, BLUE); text(g, money(rows[rows.length-1].cvd), plotW + 5, half + 30, BLUE);
  text(g, clock(keys[0] * 1000), 2, h - 2);
  const a = flowSum(60), b = flowSum(300);
  $('flowStats').textContent = `Delta 1m ${money(a.delta)} · 5m ${money(b.delta)}`;
}

function drawLiqMap() {
  if (cat === 'spot') return;
  const { g, w, h } = ctx2d('liqmap');
  if (!candles.length) return text(g, 'Loading…', 10, 20);
  if (tf === '1s') return text(g, 'Choose 1m or higher for this estimate.', 10, 20);
  const z = Calc.liqZones(candles.slice(-500)), px = candles[candles.length - 1].c;
  const lo = px * 0.88, hi = px * 1.12, y = p => (hi - p) / (hi - lo) * h;
  const max = Math.max(1, ...z.map(x => x.w));
  for (const x of z) rect(g, 62, y(x.price) - h / 160, x.w / max * (w - 66), h / 80 - 1, x.side === 'long' ? '#2ebd8599' : '#f6465d99');
  for (let k = -10; k <= 10; k += 5) { const p = px * (1 + k / 100); text(g, fp(p), 2, y(p) + 4); }
  line(g, 60, y(px), w, y(px), '#fff', [3, 3]);
  text(g, 'red: shorts liquidate above', w - 4, 12, DOWN, 'right'); text(g, 'green: longs liquidate below', w - 4, h - 4, UP, 'right');
}

function drawMtf() {
  const mark = (v, a, b) => v == null ? '<td>–</td>' : `<td class="${v ? 'up-t' : 'down-t'}">${v ? '▲ ' + a : '▼ ' + b}</td>`;
  $('mtf').innerHTML = TFS.filter(t => t[0] !== '1s').map(([i, name]) => {
    const r = mtf[i] || {};
    return `<tr data-tf="${i}"><td><b>${name}</b></td>${mark(r.vwap, r.partial ? 'above*' : 'above', r.partial ? 'below*' : 'below')}${mark(r.ema, 'up', 'down')}${mark(r.poc, 'above', 'below')}</tr>`;
  }).join('');
}

function drawChecks() {
  const cards = [];
  const add = (label, up, value) => cards.push(`<div class="check ${up == null ? '' : up ? 'up' : 'down'}"><span>${label}</span><b>${value}</b></div>`);
  if (candles.length) {
    const c = candles[candles.length - 1].c, { v, partial } = vwapNow().at(-1);
    // the same volume profile as the one drawn on the chart, so the two never disagree
    // the same levels as the chart; early in a new day that is yesterday's
    const young = MainChart.forming(), p = young ? MainChart.yesterday() : MainChart.profile() || Calc.profile(candles.slice(-120), 70);
    if (partial) add('Price vs VWAP', null, 'Not enough history');
    else add('Price vs VWAP', c >= v, `${c >= v ? 'Above' : 'Below'} ${((c / v - 1) * 100).toFixed(2)}%`);
    if (p) add(young ? 'Yesterday’s value area' : 'Value area', c > p.vah ? true : c < p.val ? false : null, c > p.vah ? 'Above' : c < p.val ? 'Below' : 'Inside');
  }
  const f = flowSum(300);
  if (f.share != null) {
    const mins = Math.min(5, Math.max(1, Math.ceil((Date.now() - startedAt) / 60000)));
    add(`Order flow, last ${mins}m`, f.share > 0.55 ? true : f.share < 0.45 ? false : null, `${(f.share * 100).toFixed(0)}% market buys`);
  }
  const m = mid();
  if (m != null) {
    const near = side => [...side].reduce((s, [p, q]) => Math.abs(p / m - 1) <= 0.001 ? s + p * q : s, 0);
    const b = near(book.b), a = near(book.a), share = b / (a + b || 1);
    add('Book within ±0.1%', share > 0.6 ? true : share < 0.4 ? false : null, `${(share * 100).toFixed(0)}% bids`);
  }
  for (const w of window.Check?.warnings() || []) add('Warning', w.up, w.short);
  $('checks').innerHTML = cards.join('');
}

function drawHeader() {
  const p = +ticker.lastPrice, c = +ticker.price24hPcnt * 100, f = +ticker.fundingRate * 100;
  $('price').textContent = p ? fp(p) : '–';
  $('chg').textContent = isFinite(c) ? c.toFixed(2) + '%' : '–'; $('chg').className = c >= 0 ? 'up-t' : 'down-t';
  $('fund').textContent = isFinite(f) ? f.toFixed(4) + '%' : '–';
  $('oi').textContent = ticker.openInterestValue ? money(+ticker.openInterestValue) : '–';
  const live = Date.now() - lastMsg < 5000;
  $('status').textContent = live ? '● live' : '● waiting'; $('status').className = live ? 'up-t' : 'down-t';
  document.title = p ? `${fp(p)} ${symbol}` : 'Bybit Monitor';
}

function drawLiqs() {
  if (!liqs.length) return $('liqs').innerHTML = '<tr><td colspan="4">None yet</td></tr>';
  $('liqs').innerHTML = liqs.slice(0, 10).map(x => `<tr><td>${clock(x.t)}</td><td class="${x.long ? 'down-t' : 'up-t'}">${x.long ? 'Long' : 'Short'}</td><td>${fp(x.p)}</td><td>${money(x.usd)}</td></tr>`).join('');
}

/* ---------- controls ---------- */
$('tfs').innerHTML = TFS.map(([i, n]) => `<button data-tf="${i}">${n}</button>`).join('');
$('tfs').onclick = e => { if (e.target.dataset.tf) setTf(e.target.dataset.tf); };
$('mtf').onclick = e => { const r = e.target.closest('tr'); if (r) { setTf(r.dataset.tf); scrollTo(0, 0); } };
$('symbol').onchange = e => openSymbol(e.target.value);
$('symbol').onfocus = e => e.target.select();
$('search').oninput = drawMarket;
$('watch').onclick = e => { const r = e.target.closest('tr[data-s]'); if (r) openSymbol(r.dataset.s); };
$('favOnly').onchange = drawMarket;
$('marketHead').onclick = e => {
  const k = e.target.dataset.k;
  if (!k) return;
  sortDir = k === sortKey ? -sortDir : k === 'symbol' ? 1 : -1; sortKey = k; drawMarket();
};
$('market').onclick = e => {
  const row = e.target.closest('tr[data-s]');
  if (!row) return;
  const s = row.dataset.s;
  if (e.target.classList.contains('star')) {
    favs.has(s) ? favs.delete(s) : favs.add(s);
    store('favs', JSON.stringify([...favs])); return drawMarket();
  }
  openSymbol(s); scrollTo(0, 0);
};

// phones pause background tabs: reload everything on return
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastMsg > 10000) start(); });

const run = (...fns) => fns.forEach(f => { try { f(); } catch (e) { console.error(f.name, e); } });
// keep the phone or laptop screen awake while monitoring, where the browser allows it
const awake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
document.addEventListener('visibilitychange', awake);
awake();
start();
loadAssets();
loadMarket();
setInterval(() => run(sampleHeat, drawHeader, drawChecks, drawFlow, drawLiqs, drawLiqMap), 1000);
setInterval(() => run(drawChart, drawHeat, drawDepth), 500);
setInterval(() => loadMtf(session), 60000);
setInterval(() => { if (tf === '1s') loadDayVwap(session).catch(() => {}); }, 30000);
setInterval(loadMarket, 10000);
// a phone or Wi-Fi can drop the feed without closing it: reconnect after 30 silent seconds
setInterval(() => { if (ws?.readyState === 1 && Date.now() - Math.max(lastMsg, openedAt) > 30000) ws.close(); }, 5000);
