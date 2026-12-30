/* Workspaces, market scanner, four-chart view and trade journal. */
window.Terminal = (() => {
  const TABS = [['trade', 'Chart'], ['plan', 'Levels & risk'], ['flow', 'Order flow'], ['pos', 'Positioning'], ['scan', 'Scanner'], ['multi', 'Multi-chart'], ['journal', 'Journal'], ['all', 'Show all']];
  let tab = store('tab') || 'trade', journal = [], slots = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'], data = [];
  if (!TABS.some(t => t[0] === tab)) tab = 'trade';
  try { journal = JSON.parse(store('journal') || '[]'); } catch {}
  try { slots = JSON.parse(store('slots')) || slots; } catch {}

  function show(next) {
    tab = next === 'pos' && cat === 'spot' ? 'trade' : next;      // spot has no positioning data
    store('tab', tab);
    for (const b of $('tabs').children) { b.classList.toggle('on', b.dataset.go === tab); b.hidden = cat === 'spot' && b.dataset.go === 'pos'; }
    for (const el of document.querySelectorAll('main > .card'))
      el.hidden = (tab !== 'all' && el.dataset.tab !== tab) || (cat === 'spot' && el.hasAttribute('data-perp'));
    if (tab === 'multi' || tab === 'all') loadMulti();
    run(drawChart, drawHeat, drawDepth, drawFlow, drawLiqMap, drawScanner);
  }

  /* ----- scanner ----- */
  function drawScanner() {
    const rows = market.filter(x => assets.has(x.symbol) && +x.turnover24h >= 1e6);
    if (!rows.length) return $('breadth').textContent = 'Loading the market…';
    const up = rows.filter(x => +x.price24hPcnt > 0).length;
    $('breadth').textContent = `${rows.length} assets with $1M+ daily volume · ${up} up, ${rows.length - up} down or flat · total volume ${money(rows.reduce((s, x) => s + +x.turnover24h, 0))}`;
    const pct = k => x => (+x[k] * 100).toFixed(k === 'fundingRate' ? 4 : 2) + '%';
    const lists = [
      ['Top gainers 24h', 'price24hPcnt', -1, pct('price24hPcnt')], ['Top losers 24h', 'price24hPcnt', 1, pct('price24hPcnt')],
      ['Most traded', 'turnover24h', -1, x => money(+x.turnover24h)]
    ];
    if (cat !== 'spot') lists.push(['Highest funding (longs pay)', 'fundingRate', -1, pct('fundingRate')],
      ['Lowest funding (shorts pay)', 'fundingRate', 1, pct('fundingRate')], ['Largest open interest', 'openInterestValue', -1, x => money(+x.openInterestValue)]);
    $('scanner').innerHTML = lists.map(([title, k, dir, f]) => `<div><h3>${title}</h3><table>${
      [...rows].sort((a, b) => (a[k] - b[k]) * dir).slice(0, 10).map(x => `<tr data-s="${x.symbol}"><td>${x.symbol}</td><td>${f(x)}</td></tr>`).join('')}</table></div>`).join('');
  }

  /* ----- four charts ----- */
  async function loadMulti() {
    if (document.hidden || (tab !== 'multi' && tab !== 'all')) return;
    const want = tf === '1s' ? '1' : tf, c = cat;
    await Promise.all(slots.map(async (s, i) => {
      try {
        const k = await klines(s, want);
        if (want === tf && c === cat && slots[i] === s) data[i] = { s, tf: want, c, k };
      } catch { data[i] = { s, tf: want, c, k: [] }; }
    }));
    drawMulti();
  }
  function drawMulti() {
    slots.forEach((s, i) => {
      const { g, w, h } = ctx2d('mini' + i), d = data[i];
      if (!w) return;
      const step = tf === '1s' ? '1' : tf;
      if (!d || d.s !== s || d.tf !== step || d.c !== cat) return text(g, 'Loading…', 8, 20);
      if (!d.k.length) return text(g, `No data for ${s}`, 8, 20);
      const cs = d.k.slice(-60), vw = Calc.vwap(d.k, step).slice(-60), bw = w / cs.length;
      const lo = Math.min(...cs.map(c => c.l)), hi = Math.max(...cs.map(c => c.h)), y = p => 18 + (hi - p) / (hi - lo || 1) * (h - 24);
      cs.forEach((c, j) => {
        const col = c.c >= c.o ? UP : DOWN, x = (j + 0.5) * bw;
        line(g, x, y(c.h), x, y(c.l), col);
        rect(g, x - bw * 0.35, y(Math.max(c.o, c.c)), Math.max(1, bw * 0.7), Math.max(1, Math.abs(y(c.o) - y(c.c))), col);
        if (j && !vw[j].partial) line(g, x - bw, y(vw[j-1].v), x, y(vw[j].v), GOLD);
      });
      const last = cs.at(-1).c, above = last >= vw.at(-1).v;
      text(g, `${TFS.find(t => t[0] === step)[1]} · ${last.toFixed(assets.get(s)?.dp ?? autoDp(last))} · ${above ? 'above' : 'below'} VWAP`, 4, 11, above ? UP : DOWN);
    });
  }

  /* ----- journal ----- */
  const pnl = t => (t.exit - t.entry) * t.qty * (t.side === 'Long' ? 1 : -1) - (t.entry + t.exit) * t.qty * t.fee / 100;
  function drawJournal() {
    const results = journal.map(pnl), wins = results.filter(x => x > 0), loss = -results.filter(x => x < 0).reduce((a, b) => a + b, 0);
    const gain = wins.reduce((a, b) => a + b, 0);
    $('jStats').textContent = journal.length ? `${journal.length} trades · win rate ${(wins.length / journal.length * 100).toFixed(0)}% · net ${(gain - loss).toFixed(2)} · profit factor ${loss ? (gain / loss).toFixed(2) : '–'} (funding not included)` : 'No trades recorded yet';
    $('jRows').innerHTML = journal.map((t, i) => `<tr><td>${new Date(t.at).toLocaleDateString()}</td><td>${esc(t.symbol)}</td><td>${t.side}</td><td>${t.entry}</td><td>${t.exit}</td><td>${t.qty}</td><td class="${results[i] >= 0 ? 'up-t' : 'down-t'}">${results[i].toFixed(2)}</td><td>${esc(t.note)}</td><td><button data-i="${i}">Delete</button></td></tr>`).reverse().join('');
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const save = () => { store('journal', JSON.stringify(journal)); drawJournal(); };
  function addTrade() {
    const n = id => +$(id).value;
    if (!(n('jEntry') > 0 && n('jExit') > 0 && n('jQty') > 0)) return $('jStats').textContent = 'Enter entry, exit and size first.';
    journal.push({ at: Date.now(), symbol, side: $('jSide').value, entry: n('jEntry'), exit: n('jExit'), qty: n('jQty'), fee: n('feePct'), note: $('jNote').value.slice(0, 200) });
    for (const id of ['jEntry', 'jExit', 'jQty', 'jNote']) $(id).value = '';
    save();
  }
  function exportCsv() {
    const cell = v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
    const rows = [['date', 'symbol', 'side', 'entry', 'exit', 'size', 'result', 'note'], ...journal.map(t => [new Date(t.at).toISOString(), t.symbol, t.side, t.entry, t.exit, t.qty, pnl(t).toFixed(2), t.note])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'trade-journal.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ----- controls ----- */
  $('tabs').innerHTML = TABS.map(([k, n]) => `<button data-go="${k}">${n}</button>`).join('');
  $('tabs').onclick = e => { if (e.target.dataset.go) show(e.target.dataset.go); };
  $('market-type').value = cat;
  $('market-type').onchange = e => { switchMarket(e.target.value); data = []; show(tab); };
  $('scanner').onclick = e => { const r = e.target.closest('tr[data-s]'); if (r) { openSymbol(r.dataset.s); show('trade'); } };
  slots.forEach((s, i) => {
    $('slot' + i).value = s;
    $('slot' + i).onchange = e => {
      let v = e.target.value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (!assets.has(v) && assets.has(v + 'USDT')) v += 'USDT';
      if (assets.has(v)) { slots[i] = v; data[i] = null; store('slots', JSON.stringify(slots)); loadMulti(); }
      e.target.value = slots[i];
    };
    $('mini' + i).onclick = () => { openSymbol(slots[i]); show('trade'); };
  });
  $('jAdd').onclick = addTrade;
  $('jExport').onclick = exportCsv;
  $('jRows').onclick = e => { if (e.target.dataset.i != null && confirm('Delete this trade?')) { journal.splice(+e.target.dataset.i, 1); save(); } };
  $('tfs').addEventListener('click', loadMulti);
  drawJournal(); show(tab);
  setInterval(() => run(drawScanner), 10000);
  setInterval(loadMulti, 10000);
  setTimeout(() => run(drawScanner), 3000);
  return { show };
})();
