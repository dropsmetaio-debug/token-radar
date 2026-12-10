// Launch Radar dashboard. Renders entirely from window.RADAR (data.js,
// written by main.ts from the same scoring pass as board.json). No network.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var rows = D.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    meta: $('meta'), spotlight: $('spotlight'), count: $('count'),
    q: $('q'), cat: $('cat'), chain: $('chain'), sort: $('sort'),
    watchOnly: $('watchOnly'), rows: $('rows'), method: $('method'),
    catRows: $('catRows'), liveRows: $('liveRows'),
    drawer: $('drawer'), drawerBody: $('drawerBody'), scrim: $('scrim'),
    closeDrawer: $('closeDrawer')
  };

  function money(n) {
    return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function compact(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n;
  }
  function pct(n) {
    if (n === null || n === undefined) return '<span class="chains">n/a</span>';
    var cls = n >= 0 ? 'up' : 'down';
    return '<span class="' + cls + '">' + (n >= 0 ? '+' : '') + n.toFixed(1) + '%</span>';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // The sixth factor: size tilt, (TVL / $100M)^-0.08, rounded as the model rounds it.
  function sizeFor(tvl) {
    return Math.round(Math.pow(tvl / 100000000, -0.08) * 10000) / 10000;
  }
  function scoreClass(s) { return s >= 60 ? 's-high' : s >= 40 ? 's-mid' : 's-low'; }

  var implieds = rows.map(function (r) { return r.implied_value_usd; });
  var logMin = Math.log10(Math.min.apply(null, implieds));
  var logMax = Math.log10(Math.max.apply(null, implieds));
  function barWidth(v) {
    return Math.max(3, ((Math.log10(v) - logMin) / (logMax - logMin)) * 100).toFixed(1);
  }

  // ---- header meta -------------------------------------------------------
  els.meta.innerHTML = [
    ['Snapshot', D.as_of],
    ['Model', D.model_version],
    ['Protocols scanned', D.protocols_scanned],
    ['Pre-token found', D.pretoken_found],
    ['Board', D.board_size + ' rows'],
    ['Watchlist', D.watchlist_size + '/' + D.watchlist_size + ' covered'],
    ['Total implied', money(D.total_implied_usd)]
  ].map(function (kv) {
    return '<span class="chip">' + esc(kv[0]) + ': <b>' + esc(kv[1]) + '</b></span>';
  }).join('');

  // ---- spotlight: the top five -------------------------------------------
  els.spotlight.innerHTML = rows.slice(0, 5).map(function (r) {
    return '<button type="button" class="spot" data-slug="' + esc(r.slug) + '">' +
      '<span class="rank">#' + r.rank + ' on the board</span>' +
      '<span class="name">' + esc(r.name) + '</span>' +
      '<span class="cat">' + esc(r.category || 'Uncategorised') + ' · TVL ' + compact(r.tvl_usd) + '</span>' +
      '<span class="value">' + compact(r.implied_value_usd) + '</span>' +
      '<span class="sub">' + money(r.implied_value_usd) + ' implied · radar ' + r.valuation.radar_score + ' · confidence ' + r.valuation.confidence + '</span>' +
      '</button>';
  }).join('');

  // ---- filter options ------------------------------------------------------
  var cats = [];
  var chains = [];
  rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) === -1) cats.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
  });
  cats.sort(); chains.sort();
  cats.forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; els.cat.appendChild(o);
  });
  chains.forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; els.chain.appendChild(o);
  });

  // ---- the board -----------------------------------------------------------
  function currentRows() {
    var q = els.q.value.trim().toLowerCase();
    var cat = els.cat.value;
    var chain = els.chain.value;
    var watch = els.watchOnly.checked;
    var out = rows.filter(function (r) {
      if (watch && !r.watchlist) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) === -1) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var mode = els.sort.value;
    var by = {
      'rank': function (a, b) { return a.rank - b.rank; },
      'implied-asc': function (a, b) { return a.implied_value_usd - b.implied_value_usd; },
      'tvl': function (a, b) { return b.tvl_usd - a.tvl_usd; },
      'change': function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); },
      'confidence': function (a, b) { return b.valuation.confidence - a.valuation.confidence; },
      'radar': function (a, b) { return b.valuation.radar_score - a.valuation.radar_score; },
      'name': function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; }
    }[mode];
    return out.sort(by);
  }

  function render() {
    var list = currentRows();
    els.count.textContent = 'Showing ' + list.length + ' of ' + rows.length + ' protocols';
    els.rows.innerHTML = list.map(function (r) {
      var v = r.valuation;
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' +
        (r.watchlist ? '<span class="badge">watchlist</span>' : '') +
        '<br><span class="pslug">' + esc(r.slug) + '</span>' +
        '<br><span class="chains">' + esc(r.chains.slice(0, 4).join(', ')) + (r.chains.length > 4 ? ' +' + (r.chains.length - 4) : '') + '</span></td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="num">' + compact(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="implied"><span class="ival">' + money(r.implied_value_usd) + '</span>' +
        '<span class="bar"><i style="width:' + barWidth(r.implied_value_usd) + '%"></i></span></td>' +
        '<td class="num">' + v.category_multiple.toFixed(2) + 'x</td>' +
        '<td class="num">' + v.momentum_multiplier.toFixed(2) + 'x</td>' +
        '<td><span class="meter"><i style="width:' + v.confidence + '%"></i></span><span class="conf-num">' + v.confidence + '</span></td>' +
        '<td class="num"><span class="score ' + scoreClass(v.radar_score) + '">' + v.radar_score + '</span></td>' +
        '</tr>';
    }).join('');
  }

  ['input', 'change'].forEach(function (ev) {
    els.q.addEventListener(ev, render);
    els.cat.addEventListener(ev, render);
    els.chain.addEventListener(ev, render);
    els.sort.addEventListener(ev, render);
    els.watchOnly.addEventListener(ev, render);
  });

  // ---- method, comparables, live ------------------------------------------
  els.method.innerHTML = D.method.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
  els.catRows.innerHTML = D.categories.map(function (c) {
    return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.comps + '</td>' +
      '<td class="num">' + c.centre_ratio.toFixed(2) + 'x</td><td class="num">' + c.multiple_used.toFixed(4) + 'x</td></tr>';
  }).join('');
  els.liveRows.innerHTML = D.live.map(function (p) {
    return '<tr><td><span class="pname">' + esc(p.name) + '</span></td><td>' + esc(p.symbol || '-') + '</td>' +
      '<td>' + esc(p.category || 'Uncategorised') + '</td><td class="num">' + compact(p.tvl_usd) + '</td>' +
      '<td class="num">' + compact(p.mcap_usd) + '</td><td class="num">' + p.ratio.toFixed(2) + 'x</td>' +
      '<td class="num">' + pct(p.change_7d) + '</td></tr>';
  }).join('');

  // ---- detail drawer ---------------------------------------------------------
  function factorRow(label, note, value) {
    return '<tr><td>' + label + '<br><span class="chains">' + note + '</span></td><td>' + value + '</td></tr>';
  }
  function openDrawer(slug) {
    var r = bySlug[slug];
    if (!r) return;
    var v = r.valuation;
    var size = sizeFor(r.tvl_usd);
    var age = r.age_days === null ? 'unreported' : r.age_days + ' days';
    var html = '<h2>' + esc(r.name) + '</h2>' +
      '<p class="dsub">#' + r.rank + ' on the board · ' + esc(r.category || 'Uncategorised') +
      (r.watchlist ? ' · on the snapshot watchlist' : ' · found below the $50M floor') + '</p>' +
      '<div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<p class="dsub">implied launch value — the model\'s own claim, from the snapshot\'s figures alone</p>' +
      '<table class="factors">' +
      factorRow('TVL', 'the protocol\'s own size in the snapshot', money(r.tvl_usd)) +
      factorRow('x Category multiple', v.category_comps + ' traded comparable(s) in ' + esc(r.category || 'its category') + ', geometric mean shrunk to the global centre', v.category_multiple.toFixed(4) + 'x') +
      factorRow('x Momentum', '7-day TVL change ' + (r.change_7d === null ? 'unreported' : r.change_7d.toFixed(2) + '%') + ', damped', v.momentum_multiplier.toFixed(4) + 'x') +
      factorRow('x Track record', 'listed ' + (r.listed_at || 'unreported') + ' — ' + age + ' with no token recorded', v.track_multiplier.toFixed(4) + 'x') +
      factorRow('x Reach', r.chains.length + ' chain(s): ' + esc(r.chains.join(', ')), v.reach_multiplier.toFixed(4) + 'x') +
      factorRow('x Size', '(TVL / $100M)^-0.08 — large protocols launch at lower multiples', size.toFixed(4) + 'x') +
      factorRow('= Implied value', 'TVL x multiple x momentum x track x reach x size, rounded', money(r.implied_value_usd)) +
      '</table>' +
      '<div class="kv">' +
      '<div><span>Confidence</span><b>' + v.confidence + ' / 100</b></div>' +
      '<div><span>Radar score</span><b>' + v.radar_score + ' / 100</b></div>' +
      '<div><span>TVL</span><b>' + money(r.tvl_usd) + '</b></div>' +
      '<div><span>7-day change</span><b>' + (r.change_7d === null ? 'unreported' : r.change_7d.toFixed(2) + '%') + '</b></div>' +
      '<div><span>Listed</span><b>' + (r.listed_at || 'unreported') + '</b></div>' +
      '<div><span>Chains</span><b>' + r.chains.length + '</b></div>' +
      '</div>' +
      '<h3 class="sub-title">Farm plan — six steps</h3>' +
      '<ol class="plan">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    els.drawerBody.innerHTML = html;
    els.drawer.hidden = false;
    els.scrim.hidden = false;
    if (window.location.hash !== '#p=' + slug) {
      history.replaceState(null, '', '#p=' + slug);
    }
  }
  function closeDrawer() {
    els.drawer.hidden = true;
    els.scrim.hidden = true;
    if (window.location.hash.indexOf('#p=') === 0) history.replaceState(null, '', window.location.pathname);
  }
  els.closeDrawer.addEventListener('click', closeDrawer);
  els.scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });
  document.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== document.body) {
      if (t.getAttribute && t.getAttribute('data-slug')) { openDrawer(t.getAttribute('data-slug')); return; }
      t = t.parentNode;
    }
  });

  // ---- deep links --------------------------------------------------------------
  function applyHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) { render(); return; }
    var parts = h.split('&');
    var hasProtocol = false;
    for (var i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=');
      var key = decodeURIComponent(kv[0] || '');
      var val = decodeURIComponent(kv[1] || '');
      if (key === 'p' && bySlug[val]) { hasProtocol = true; openDrawer(val); }
      if (key === 'cat') { els.cat.value = val; }
      if (key === 'chain') { els.chain.value = val; }
    }
    if (!hasProtocol) { els.drawer.hidden = true; els.scrim.hidden = true; }
    render();
  }
  window.addEventListener('hashchange', applyHash);

  render();
  applyHash();
})();
