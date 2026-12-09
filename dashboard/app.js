// Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, its filters, a per-protocol detail view with the model's own
// arithmetic, the traded protocols the multiples were learned from, and the methodology.
// No network: every byte it shows arrived in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var M = DATA.model;
  var app = document.getElementById('board');
  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    category: params.get('cat') || 'all',
    chain: params.get('chain') || 'all',
    sort: 'implied',
    dir: -1,
    watchOnly: false,
    selected: params.get('detail') || null,
  };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return Math.round(days) + ' days';
  }
  function fmtMult(n) { return n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0'); }

  // The page re-derives a row's implied value from the figures the row itself states (its TVL,
  // its category multiple and its three multipliers, all printed in the detail view), so a reader
  // can check the board against the code without trusting either one.
  function impliedOf(row) {
    return Math.max(1, Math.round(row.tvl_usd * row.category_multiple * row.momentum_multiplier * row.breadth_multiplier * row.endurance_multiplier));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  var bySlug = {};
  DATA.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var catInfo = {};
  M.categories.forEach(function (c) { catInfo[c.category] = c; });

  // ------------------------------------------------------------- masthead
  var covered = DATA.rows.filter(function (r) { return r.on_watchlist; }).length;
  var stats = el('div', { class: 'stats' },
    stat(DATA.counts.protocols, 'protocols scanned'),
    stat(DATA.counts.board, 'pre-token ranked'),
    stat(covered + ' / ' + DATA.counts.watchlist, 'watchlist covered'),
    stat(DATA.counts.products_set_aside, 'products set aside'),
    stat(DATA.counts.already_trading, 'already have a token'));
  function stat(value, label) {
    return el('div', { class: 'stat' }, el('b', { text: String(value) }), el('span', { text: label }));
  }
  app.appendChild(el('header', { class: 'masthead' },
    el('p', { class: 'kicker', text: 'Token launch radar · snapshot ' + DATA.as_of }),
    el('h1', {}, 'Launch ', el('span', { class: 'sweep', text: 'Radar' })),
    el('p', { class: 'lede', text: 'Every protocol in the frozen DefiLlama snapshot that records no token, ranked by the market value a launch would plausibly carry. The value is learned from the protocols that already trade: each category is priced at its traded peers\u2019 market-cap-to-TVL multiple, then adjusted for the protocol\u2019s own momentum, chain breadth and years run with no token. Click any row for the full arithmetic and its farm plan.' }),
    stats));

  // ------------------------------------------------------------- controls
  var search = el('input', { type: 'search', placeholder: 'Search by name or slug\u2026', value: state.q, 'aria-label': 'Search protocols' });
  search.addEventListener('input', function () { state.q = search.value; renderTable(); });
  var catSel = el('select', { 'aria-label': 'Filter by category' });
  catSel.appendChild(el('option', { value: 'all', text: 'All categories' }));
  Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Uncategorized'; }))).sort().forEach(function (c) {
    catSel.appendChild(el('option', { value: c, text: c }));
  });
  catSel.value = state.category;
  catSel.addEventListener('change', function () { state.category = catSel.value; renderTable(); });
  var chainSel = el('select', { 'aria-label': 'Filter by chain' });
  chainSel.appendChild(el('option', { value: 'all', text: 'All chains' }));
  Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains; }))).sort().forEach(function (c) {
    chainSel.appendChild(el('option', { value: c, text: c }));
  });
  chainSel.value = state.chain;
  chainSel.addEventListener('change', function () { state.chain = chainSel.value; renderTable(); });
  var sortSel = el('select', { 'aria-label': 'Sort the board' },
    el('option', { value: 'implied', text: 'Sort: implied value' }),
    el('option', { value: 'tvl', text: 'Sort: TVL' }),
    el('option', { value: 'ratio', text: 'Sort: implied / TVL' }),
    el('option', { value: 'change', text: 'Sort: 7d change' }),
    el('option', { value: 'age', text: 'Sort: age without a token' }),
    el('option', { value: 'name', text: 'Sort: name' }));
  sortSel.addEventListener('change', function () { state.sort = sortSel.value; state.dir = state.sort === 'name' ? 1 : -1; renderTable(); });
  var dirBtn = el('button', { type: 'button', text: 'High \u2192 low' });
  dirBtn.addEventListener('click', function () {
    state.dir = -state.dir;
    dirBtn.textContent = state.dir === -1 ? 'High \u2192 low' : 'Low \u2192 high';
    renderTable();
  });
  var watchBox = el('input', { type: 'checkbox' });
  watchBox.addEventListener('change', function () { state.watchOnly = watchBox.checked; renderTable(); });
  var countLine = el('span', { class: 'count' });
  app.appendChild(el('div', { class: 'controls' },
    search, catSel, chainSel, sortSel, dirBtn,
    el('label', { class: 'check' }, watchBox, 'Watchlist only'), countLine));

  // ------------------------------------------------------------- detail
  var detail = el('section', { class: 'detail', hidden: true });
  app.appendChild(detail);
  function showDetail(row) {
    state.selected = row.slug;
    detail.hidden = false;
    detail.textContent = '';
    var info = catInfo[row.category || 'Uncategorized'];
    var check = impliedOf(row);
    var head = el('header', {},
      el('h2', { text: row.name }),
      el('div', { class: 'badges' },
        row.on_watchlist ? el('span', { class: 'badge watch', text: '\u2605 on the watchlist' }) : null,
        el('span', { class: 'badge', text: row.category || 'Uncategorized' }),
        el('span', { class: 'badge', text: 'rank #' + row.rank + ' of ' + DATA.counts.board }),
        el('span', { class: 'badge', text: 'pre-token' })),
      el('button', { class: 'close', type: 'button', text: 'Close', onclick: function () { state.selected = null; detail.hidden = true; renderTable(); } }));
    var grid = el('div', { class: 'grid' },
      cell(fmtUsd(row.implied_value_usd), 'implied launch value'),
      cell(fmtUsd(row.tvl_usd), 'TVL'),
      cell((row.implied_value_usd / row.tvl_usd).toFixed(2) + '\u00d7', 'implied / TVL'),
      cell(fmtPct(row.change_7d), 'TVL change, 7d'),
      cell(fmtAge(row.age_days), 'run with no token'),
      cell(row.chains.length ? row.chains.join(', ') : 'n/a', 'chains'));
    var rows = [
      ['TVL (snapshot)', fmtUsd(row.tvl_usd)],
      [row.comps === 0
        ? (row.category || 'Uncategorized') + ' multiple \u2014 no traded peers in the snapshot: the global median'
        : (row.category || 'Uncategorized') + ' multiple \u2014 median of ' + row.comps + ' traded peer' + (row.comps === 1 ? '' : 's') + (info && info.raw_median !== null ? ', raw median ' + info.raw_median + '\u00d7' : ''), '\u00d7 ' + fmtMult(row.category_multiple)],
      ['Momentum \u2014 7d TVL change ' + fmtPct(row.change_7d), '\u00d7 ' + fmtMult(row.momentum_multiplier)],
      ['Breadth \u2014 ' + row.chains.length + ' chain' + (row.chains.length === 1 ? '' : 's'), '\u00d7 ' + fmtMult(row.breadth_multiplier)],
      ['Endurance \u2014 ' + fmtAge(row.age_days) + ' with no token', '\u00d7 ' + fmtMult(row.endurance_multiplier)],
    ];
    var table = el('table', { class: 'breakdown' },
      rows.map(function (r) { return el('tr', {}, el('th', { text: r[0] }), el('td', { class: 'v', text: r[1] })); }),
      el('tr', { class: 'total' }, el('th', { text: 'Implied value' }), el('td', { class: 'v', text: fmtUsd(row.implied_value_usd) })));
    var checkLine = el('p', { class: 'checkline', text: check === row.implied_value_usd
      ? 'Page check: re-derived from the figures above, $' + check.toLocaleString('en-US') + ' \u2014 matches board.json to the dollar.'
      : 'Page check: re-derived $' + check.toLocaleString('en-US') + ' against the board\u2019s $' + row.implied_value_usd.toLocaleString('en-US') + '.' });
    var farm = el('ol', { class: 'farm' }, row.farm_steps.map(function (s) { return el('li', { text: s }); }));
    detail.appendChild(head);
    detail.appendChild(grid);
    detail.appendChild(el('h3', { text: 'How the value is built' }));
    detail.appendChild(table);
    detail.appendChild(checkLine);
    detail.appendChild(el('h3', { text: 'Farm plan' }));
    detail.appendChild(farm);
    detail.scrollIntoView({ block: 'nearest' });
  }
  function cell(value, label) {
    return el('div', { class: 'cell' }, el('b', { text: value }), el('span', { text: label }));
  }

  // ------------------------------------------------------------- board
  var wrap = el('div', { class: 'board-wrap' });
  app.appendChild(wrap);
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.watchOnly && !r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      return true;
    });
    var key = {
      implied: function (r) { return r.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; },
      ratio: function (r) { return r.implied_value_usd / r.tvl_usd; },
      change: function (r) { return r.change_7d === null ? null : r.change_7d; },
      age: function (r) { return r.age_days === null ? null : r.age_days; },
      name: function (r) { return r.name.toLowerCase(); },
    }[state.sort];
    rows.sort(function (a, b) {
      var ka = key(a), kb = key(b);
      // An unreported figure sorts last in both directions: "no data" is not the smallest value.
      if (ka === null && kb === null) return a.rank - b.rank;
      if (ka === null) return 1;
      if (kb === null) return -1;
      if (ka < kb) return -state.dir;
      if (ka > kb) return state.dir;
      return a.rank - b.rank;
    });
    return rows;
  }
  function renderTable() {
    var rows = visibleRows();
    countLine.textContent = rows.length + ' of ' + DATA.counts.board + ' protocols';
    wrap.textContent = '';
    if (rows.length === 0) {
      wrap.appendChild(el('div', { class: 'empty', text: 'No protocol matches those filters. Loosen the search or clear a filter.' }));
      return;
    }
    var head = el('thead', {}, el('tr', {},
      el('th', { class: 'num', text: '#' }), el('th', { text: 'Protocol' }), el('th', { text: 'Category' }),
      el('th', { text: 'Chains' }), el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: '7d %' }),
      el('th', { class: 'num', text: 'Implied value' }), el('th', { class: 'num', text: 'Impl / TVL' }), el('th', { class: 'num', text: 'Age' })));
    var body = el('tbody', {}, rows.map(function (r) {
      var chg = el('td', { class: 'num ' + (r.change_7d === null ? 'flat' : r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : 'flat'), text: fmtPct(r.change_7d) });
      return el('tr', { class: r.slug === state.selected ? 'selected' : '', onclick: function () { showDetail(r); renderTable(); } },
        el('td', { class: 'rank num', text: String(r.rank) }),
        el('td', { class: 'name' }, r.on_watchlist ? el('span', { class: 'star', text: '\u2605 ' }) : null, r.name),
        el('td', { class: 'cat', text: r.category || 'Uncategorized' }),
        el('td', { class: 'chains', text: r.chains.length ? r.chains[0] + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '') : 'n/a' }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        chg,
        el('td', { class: 'num implied', text: fmtUsd(r.implied_value_usd) }),
        el('td', { class: 'num', text: (r.implied_value_usd / r.tvl_usd).toFixed(2) + '\u00d7' }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }));
    }));
    wrap.appendChild(el('table', { class: 'board' }, head, body));
  }
  renderTable();
  if (state.selected && bySlug[state.selected]) showDetail(bySlug[state.selected]);

  // ------------------------------------------------------------- yardsticks
  var compsSection = el('section', { class: 'block' },
    el('h2', { text: 'Already trading \u2014 the yardsticks, not the board' }),
    el('p', {}, 'These protocols already have a token, so they are never ranked here. They matter because they set the prices: each category\u2019s multiple is the median market-cap/TVL of its traded members, shrunk toward the global median of ', el('b', { text: M.global_median + '\u00d7' }), ' across ', el('b', { text: M.global_comps + ' traded protocols' }), '. A launch is priced the way the market already prices its living peers \u2014 no name on the board is hand-picked or hand-priced.'));
  var compTable = el('table', { class: 'mini' },
    el('thead', {}, el('tr', {},
      el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { class: 'num', text: 'TVL' }),
      el('th', { class: 'num', text: 'Market cap' }), el('th', { class: 'num', text: 'Mcap / TVL' }))),
    el('tbody', {}, DATA.comps.map(function (c) {
      return el('tr', {},
        el('td', { text: c.name + (c.symbol ? ' (' + c.symbol + ')' : '') }),
        el('td', { text: c.category || 'Uncategorized' }),
        el('td', { class: 'num', text: fmtUsd(c.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(c.mcap_usd) }),
        el('td', { class: 'num', text: c.ratio.toFixed(2) + '\u00d7' }));
    })));
  compsSection.appendChild(compTable);
  app.appendChild(compsSection);

  // ------------------------------------------------------------- methodology
  var method = el('section', { class: 'block' },
    el('h2', { text: 'Methodology \u2014 what this number is, and what it is not' }),
    el('div', { class: 'formula', text: 'implied value = TVL \u00d7 category multiple \u00d7 momentum \u00d7 breadth \u00d7 endurance' }),
    el('p', {}, el('b', { text: 'Category multiple. ' }), 'For each category, the median market-cap/TVL of its traded protocols in this snapshot, shrunk toward the global median with weight K = ' + M.shrinkage_k + ' (multiple = (n \u00d7 category median + K \u00d7 global median) / (n + K)) and clamped to [' + M.multiple_floor + ', ' + M.multiple_cap + ']. Before the shrinkage, a category median is read at a bound of ' + M.raw_cap_factor + '\u00d7 the global median in either direction: the one traded prediction market\u2019s raw median is 400\u00d7, because the TVL recorded for it is a slice of its business, and past ' + M.raw_cap_factor + '\u00d7 a thin category\u2019s ratio is measuring a gap in the record, not a price. The table below prints every raw median beside the multiple used, so the bound is visible wherever it bites. Thin categories lean on the market as a whole instead of on two outliers; a category with no traded peer uses the global median and the detail view says so.'),
    el('p', {}, el('b', { text: 'Momentum. ' }), '1 + ' + M.momentum_strength + ' \u00d7 tanh(7d change / ' + M.momentum_scale + '). Growth in the last week counts, shrinkage counts against, and the tanh keeps any single week inside about \u00b130%. No reported change scores a neutral 1.00.'),
    el('p', {}, el('b', { text: 'Breadth. ' }), '1 + ' + M.breadth_per_log_chain + ' \u00d7 ln(chains). A protocol live on more chains has more independent user bases a token can reach; the logarithm stops a 30-chain bridge from swamping a focused app.'),
    el('p', {}, el('b', { text: 'Endurance. ' }), M.endurance_floor + ' + ' + M.endurance_span + ' \u00d7 ln(1 + age) / ln(1 + ' + M.endurance_horizon_days + ' days). Years operated with no token is the best available evidence that TVL is a business rather than a mercenary farm, so it earns a premium that saturates at five years. An unknown listing date scores the board\u2019s median age, ' + M.unknown_age_days + ' days.'),
    el('p', {}, el('b', { text: 'The universe. ' }), 'A row must record no token in the snapshot and must not be a wrapped, staked, bridged or exchange product of something that already trades, nor a versioned re-release: those are not launches waiting to happen. Everything else pre-token is ranked, from the $50M watchlist floor down to the snapshot\u2019s $5M floor. All ' + DATA.counts.watchlist + ' watchlist protocols are on the board.'),
    el('ul', { class: 'notes' },
      el('li', {}, el('b', { text: 'Conservative on purpose. ' }), 'The multiples use circulating market cap, not fully diluted value, so they price a launch the way seasoned peers trade today, not the way launch guides ask. Launch-day FDVs usually print above these seasoned multiples \u2014 published launch guides quote 0.3\u20132\u00d7 TVL for DEX and lending launches \u2014 so read every figure as the floor a launch would have to fall back to, not the price a launch would open at. No launch premium is added: a premium the sealed data cannot measure would move every figure without moving a single rank, and the ranks are the claim. Treat every figure as a ranking device, not a price prediction.'),
      el('li', {}, el('b', { text: 'Frozen data. ' }), 'Everything derives from the one sealed snapshot named below. Nothing is fetched, refreshed or tracked live.'),
      el('li', {}, el('b', { text: 'Farm plans are checklists, not advice. ' }), 'Costs are working capital plus typical gas on the named chain; an airdrop is never guaranteed, and no step ever asks you to pay to claim one.')));
  var multTable = el('table', { class: 'mini' },
    el('thead', {}, el('tr', {},
      el('th', { text: 'Category' }), el('th', { class: 'num', text: 'Traded peers' }),
      el('th', { class: 'num', text: 'Raw median' }), el('th', { class: 'num', text: 'Multiple used' }))),
    el('tbody', {}, M.categories.map(function (c) {
      return el('tr', {},
        el('td', { text: c.category }),
        el('td', { class: 'num', text: String(c.comps) }),
        el('td', { class: 'num', text: c.raw_median === null ? 'n/a' : c.raw_median + '\u00d7' }),
        el('td', { class: 'num', text: c.multiple + '\u00d7' }));
    })));
  method.appendChild(multTable);
  app.appendChild(method);

  app.appendChild(el('footer', {},
    el('div', { class: 'src', text: 'Source: ' + DATA.source }),
    el('div', { text: 'Model ' + M.version + ' \u00b7 board, data and page are written by one program from the same snapshot; the detail view re-derives every value it shows.' })));
  app.setAttribute('aria-busy', 'false');
})();
