// Radar-3 page logic: render the board from window.RADAR (data.js, written
// by main.ts from the same fitted model), filter and sort it in the
// browser, and open a detail drawer with the farm plan for any row.
// No network, no framework: the dossier source is the whole page.

(function () {
  var data = window.RADAR;
  var rows = data.rows;
  var v = data.validation;
  var maxValue = rows[0].implied_value_usd;

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'k';
    return '$' + n;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pct(g) {
    if (g == null) return '<span class="num">—</span>';
    var cls = g >= 0 ? 'up' : 'down';
    return '<span class="num ' + cls + '">' + (g >= 0 ? '+' : '') + g.toFixed(1) + '%</span>';
  }

  // Header stats: coverage first, because the watchlist is the floor.
  document.getElementById('stats').innerHTML =
    '<div class="stat"><b>' + data.board_size + '</b><span>ranked rows</span></div>' +
    '<div class="stat"><b>' + data.watchlist_size + '/' + data.watchlist_size + '</b><span>watchlist covered</span></div>' +
    '<div class="stat"><b>' + data.early_size + '</b><span>early, below floor</span></div>' +
    '<div class="stat"><b>' + esc(data.as_of) + '</b><span>snapshot date</span></div>';

  // Validation panel: the fit must show its held-out score next to the
  // starter formula it replaces, or the board is just an opinion.
  var improvement = Math.round((1 - v.heldout_median_log_error / v.starter_median_log_error) * 100);
  document.getElementById('validation').innerHTML =
    '<h2>How the value model earned its place</h2>' +
    '<p>The snapshot records <b>' + v.live_rows + ' protocols whose token already trades</b>, each with TVL and market cap. ' +
    'Radar-3 fits log<sub>10</sub>(market cap) on log<sub>10</sub>(TVL), clipped 7-day growth, log age and chain count ' +
    'by ridge regression (λ=' + v.lambda + '), training on ' + v.train_rows + ' live rows and holding out ' + v.heldout_rows + ' it never sees.</p>' +
    '<p>Held-out median absolute log<sub>10</sub> error: <span class="win">' + v.heldout_median_log_error + ' fitted</span> vs ' +
    v.starter_median_log_error + ' for the house starter formula (0.25 × TVL × growth × maturity) — ' +
    '<span class="win">' + improvement + '% closer</span> on unseen protocols. Mean error ' + v.heldout_mean_log_error +
    ' vs ' + v.starter_mean_log_error + '. The board then refits on all ' + v.live_rows + ' live rows and applies that one function to every pre-token row; ' +
    'implied multiples are clamped to 0.02×–3× TVL so extrapolation never claims the absurd.</p>' +
    '<p class="mono">weights [intercept, logTVL, growth, logAge, chains] = [' + v.weights.join(', ') + ']</p>';

  // Category filter options come from the board itself.
  var cats = {};
  rows.forEach(function (r) { if (r.category) cats[r.category] = true; });
  var catSelect = document.getElementById('cat');
  Object.keys(cats).sort().forEach(function (c) {
    var opt = document.createElement('option');
    opt.value = c; opt.textContent = c;
    catSelect.appendChild(opt);
  });

  var tbody = document.getElementById('rows');
  var count = document.getElementById('count');

  function visible() {
    var q = document.getElementById('q').value.toLowerCase();
    var cat = catSelect.value;
    var scope = document.getElementById('scope').value;
    var sort = document.getElementById('sort').value;
    var out = rows.filter(function (r) {
      if (cat && r.category !== cat) return false;
      if (scope === 'watch' && !r.watchlist) return false;
      if (scope === 'early' && r.watchlist) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var key = {
      rank: function (r) { return r.rank; },
      value: function (r) { return -r.implied_value_usd; },
      tvl: function (r) { return -r.tvl_usd; },
      growth: function (r) { return -(r.change_7d == null ? -999 : r.change_7d); },
      multiple: function (r) { return -r.multiple_of_tvl; }
    }[sort];
    return out.sort(function (a, b) { return key(a) - key(b); });
  }

  function render() {
    var list = visible();
    count.textContent = list.length + ' of ' + rows.length + ' rows';
    tbody.innerHTML = list.map(function (r) {
      var width = Math.max(2, Math.round((r.implied_value_usd / maxValue) * 120));
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' +
          (r.watchlist ? '<span class="tag">watchlist</span>' : '<span class="tag early">early</span>') +
          '<div class="slug">' + esc(r.slug) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + '</div></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td>' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + (r.age_days == null ? '—' : r.age_days + 'd') + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b><div class="bar" style="width:' + width + 'px"></div></td>' +
        '<td class="num">' + r.multiple_of_tvl.toFixed(2) + '×</td>' +
        '<td>›</td></tr>';
    }).join('');
    Array.prototype.forEach.call(tbody.querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
    });
  }

  function openDetail(slug) {
    var r = rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    document.getElementById('detail').innerHTML =
      '<h2>#' + r.rank + ' ' + esc(r.name) + '</h2>' +
      '<p class="slug">' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') + ' · ' + esc(r.chains.join(', ')) +
      (r.watchlist ? ' · on the watchlist' : ' · early row below the $50M floor') + '</p>' +
      '<div class="kv">' +
        '<div><span>Implied value</span><b>' + money(r.implied_value_usd) + '</b></div>' +
        '<div><span>Multiple of TVL</span><b>' + r.multiple_of_tvl.toFixed(2) + '×</b></div>' +
        '<div><span>TVL</span><b>' + money(r.tvl_usd) + '</b></div>' +
        '<div><span>7-day growth</span><b>' + (r.change_7d == null ? 'unreported' : r.change_7d.toFixed(1) + '%') + '</b></div>' +
        '<div><span>Age, no token recorded</span><b>' + (r.age_days == null ? 'unknown' : r.age_days + ' days') + '</b></div>' +
        '<div><span>Chains</span><b>' + r.chains.length + '</b></div>' +
      '</div>' +
      '<h3>Farm plan</h3><ol>' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol>' +
      '<p>The implied value is the fitted model\'s claim for a token that does not exist yet, ' +
      'priced the way live peers with similar TVL, growth, age and chain reach are priced today.</p>';
    document.getElementById('drawer').hidden = false;
  }

  document.getElementById('close').addEventListener('click', function () {
    document.getElementById('drawer').hidden = true;
  });
  ['q', 'cat', 'scope', 'sort'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });

  // Live peers stay visibly separate: the market's own values, not the
  // model's, so a reader can sanity-check the multiples above.
  document.getElementById('live').innerHTML =
    '<h2>Already trading — the training set, kept apart</h2>' +
    '<p>These protocols record a token and a market cap, so they are never ranked on the board. ' +
    'They are the rows the model learned from; their market-cap-to-TVL multiples are the reality the implied values imitate.</p>' +
    '<div class="live-grid">' +
    data.live.map(function (p) {
      return '<span>' + esc(p.name) + ' · ' + money(p.mcap_usd) + ' · ' + p.multiple.toFixed(2) + '× TVL</span>';
    }).join('') + '</div>';

  render();

  // Screenshot hooks: ?detail=<slug> opens a row, ?filter=<text> prefills
  // the search, so the three dossier screenshots show real states.
  var params = new URLSearchParams(location.search);
  if (params.get('filter')) {
    document.getElementById('q').value = params.get('filter');
    render();
  }
  if (params.get('detail')) openDetail(params.get('detail'));
})();
