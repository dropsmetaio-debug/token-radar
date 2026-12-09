// Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts from the
// same scoring pass as board.json, so the page and the board can never disagree) and renders:
// the summary strip, the validation strip, the method, the leading contacts (the board's five
// largest implied launches), the filterable board, a detail drawer per protocol with the
// model's own arithmetic and the farm plan, and the already-launched comparables set apart.
// No network and no fetch: every byte it shows arrived inside data.js.
'use strict';

const D = window.RADAR;
const $ = (id) => document.getElementById(id);

/* ---------------------------------------------------------------- formatting */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + n;
}
function pct(n) {
  if (n === null || n === undefined) return '—';
  return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
}
function ageText(days) {
  if (days === null || days === undefined) return '—';
  if (days < 30) return days + 'd';
  if (days < 365) return Math.round(days / 30.4) + 'mo';
  return (days / 365).toFixed(1) + 'y';
}
function meter(score) {
  const cls = score >= 65 ? '' : score >= 45 ? ' warn' : ' low';
  return `<span class="meter${cls}"><i style="width:${score}%"></i></span>${score}`;
}
function scoreChip(score) {
  const cls = score >= 70 ? ' hi' : score < 45 ? ' lo' : '';
  return `<span class="score-chip${cls}">${score}</span>`;
}

/* The board's value spread, once: the implied column's size bars are log-scaled against it,
   so a $1B launch and a $6M launch read differently at a glance without lying about either. */
const LOG_MIN = Math.log(Math.min(...D.rows.map((r) => r.implied_value_usd)));
const LOG_MAX = Math.log(Math.max(...D.rows.map((r) => r.implied_value_usd)));
function valueBar(n) {
  const frac = LOG_MAX > LOG_MIN ? (Math.log(n) - LOG_MIN) / (LOG_MAX - LOG_MIN) : 0;
  return `<span class="vbar"><i style="width:${Math.max(3, Math.round(frac * 100))}%"></i></span>`;
}

/* ---------------------------------------------------------------- header + method */
function renderStats() {
  const cells = [
    [D.protocols_scanned, 'protocols scanned'],
    [D.watchlist_size, 'watchlist covered'],
    [D.board_size, 'protocols ranked'],
    [money(D.total_implied_usd), 'total implied value'],
    [D.as_of, 'snapshot date'],
  ];
  $('stats').innerHTML = cells.map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');
}

function renderMethod() {
  const cats = D.categories.slice(0, 12).map((c) =>
    `<tr><td>${esc(c.category)}</td><td>${c.comps}</td><td>${c.centre_ratio.toFixed(2)}x</td><td>${c.multiple_used.toFixed(2)}x</td></tr>`).join('');
  $('method').innerHTML = `
    <div class="panel">
      <div class="method-head">
        <h2>How this board is built</h2>
        <span class="pill">model ${esc(D.model_version)}</span>
        <span class="hint">Every number below can be traced back to this arithmetic — open any row to see it worked for that protocol.</span>
      </div>
      <div class="method-body">
        <div>${D.method.map((m) => `<p>${esc(m)}</p>`).join('')}</div>
        <div>
          <p><b>Category multiples</b> — the market's own market-cap / TVL geometric means, from the
          ${D.set_aside} protocols that already record a token. Global centre: ${D.global_centre_ratio.toFixed(2)}x.</p>
          <table class="cat-table"><thead><tr><th>Category</th><th>Comps</th><th>Centre</th><th>Used</th></tr></thead>
          <tbody>${cats}</tbody></table>
        </div>
      </div>
    </div>`;
}

/* ---------------------------------------------------------- validation strip
   The model's leave-one-out results, measured against the snapshot's own 128 traded
   comparables with the shipped code (eval harness, re-run at every model change):
   each comparable is priced as if it had no token, its own ratio left out, and the
   prediction is compared with the market cap it actually carries. These four numbers
   are properties of model launch-radar-4, verified 2026-12-10; the coverage counts
   beside them are read live from this board's data. */
const PROOF = { loo_n: 128, med: '0.65', within2: '24.2%', within3: '37.5%', worst_fold: '0.78' };

function renderProof() {
  const covered = D.rows.filter((r) => r.watchlist).length;
  const cells = [
    [PROOF.med, 'median error (log₁₀)'],
    [PROOF.within2, 'within 2× of real cap'],
    [PROOF.within3, 'within 3× of real cap'],
    [PROOF.worst_fold, 'worst category fold'],
    [`${covered}/${D.watchlist_size}`, 'watchlist covered'],
    [String(D.board_size), 'protocols ranked'],
  ];
  $('proof').innerHTML = `
    <div class="proof-label">Validated leave-one-out<br>on ${PROOF.loo_n} traded comparables</div>
    ${cells.map(([v, l]) => `<div class="proof-cell"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}
    <div class="proof-note">Backtested, not asserted: every comparable was priced as if pre-token, its own ratio excluded. Errors are wide and shown on purpose — treat each row as an estimate, not a promise.</div>`;
}

/* ---------------------------------------------------------------- leading contacts */
function leaderHtml(r, first) {
  const badge = r.watchlist ? '<span class="pill">watchlist</span>' : '<span class="pill early">early</span>';
  const trend = r.change_7d === null ? '' : r.change_7d >= 0 ? ' pos' : ' neg';
  return `<article class="leader${first ? ' first' : ''}" tabindex="0" data-slug="${esc(r.slug)}" aria-label="Rank ${r.rank}: ${esc(r.name)}">
    <div class="l-rank">CONTACT ${String(r.rank).padStart(2, '0')} · RANK #${r.rank} OF ${D.board_size}</div>
    <p class="l-name">${esc(r.name)}${badge}</p>
    <div class="l-cat">${esc(r.category ?? 'Uncategorised')} · ${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ` +${r.chains.length - 3}` : ''}</div>
    <div class="l-value">${money(r.implied_value_usd)}</div>
    <div class="l-value-label">implied launch value</div>
    <div class="l-meta">
      <span>TVL <b>${money(r.tvl_usd)}</b></span>
      <span>7d <b class="${trend.trim()}">${pct(r.change_7d)}</b></span>
      <span>score ${scoreChip(r.valuation.radar_score)}</span>
      <span>confidence ${meter(r.valuation.confidence)}</span>
    </div>
  </article>`;
}

function isDefaultView() {
  return state.q.trim() === '' && state.category === '' && state.chain === '' && !state.watch && state.sort === 'rank';
}

function renderLeaders() {
  const el = $('leaders');
  if (!isDefaultView()) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = D.rows.slice(0, 5).map((r, i) => leaderHtml(r, i === 0)).join('');
}

/* ---------------------------------------------------------------- board */
const state = { q: '', category: '', chain: '', sort: 'rank', watch: false };

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let rows = D.rows.filter((r) => {
    if (state.watch && !r.watchlist) return false;
    if (state.category && (r.category ?? '') !== state.category) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (q) {
      const hay = `${r.name} ${r.slug} ${r.category ?? ''} ${r.chains.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    score: (a, b) => b.valuation.radar_score - a.valuation.radar_score,
    confidence: (a, b) => b.valuation.confidence - a.valuation.confidence,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    change: (a, b) => (b.change_7d ?? -1e9) - (a.change_7d ?? -1e9),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
  }[state.sort];
  rows = rows.sort(by);
  return rows;
}

function rowHtml(r) {
  const badge = r.watchlist ? '<span class="pill">watchlist</span>' : '<span class="pill early">early</span>';
  const trend = r.change_7d === null ? '' : r.change_7d >= 0 ? ' pos' : ' neg';
  return `<tr tabindex="0" data-slug="${esc(r.slug)}"${r.rank <= 3 ? ' class="top"' : ''}>
    <td class="num rank">${r.rank}</td>
    <td><span class="name">${esc(r.name)}${badge}</span><span class="slug">${esc(r.slug)}</span></td>
    <td>${esc(r.category ?? '—')}</td>
    <td class="chains">${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ` +${r.chains.length - 3}` : ''}</td>
    <td class="num">${money(r.tvl_usd)}</td>
    <td class="num${trend}">${pct(r.change_7d)}</td>
    <td class="num">${ageText(r.age_days)}</td>
    <td class="num implied">${money(r.implied_value_usd)}${valueBar(r.implied_value_usd)}</td>
    <td class="num">${scoreChip(r.valuation.radar_score)}</td>
    <td class="num">${meter(r.valuation.confidence)}</td>
  </tr>`;
}

function renderBoard() {
  const rows = visibleRows();
  $('rows').innerHTML = rows.length > 0
    ? rows.map(rowHtml).join('')
    : '<tr class="empty-row"><td colspan="10">No protocol matches those filters. Loosen one and the radar sweeps again.</td></tr>';
  $('count').textContent = `showing ${rows.length} of ${D.board_size} ranked protocols`;
  renderLeaders();
}

/* ---------------------------------------------------------------- live comparables */
function renderLive() {
  const cards = D.live.map((p) => `
    <div class="live-card">
      <div><span class="lc-name">${esc(p.name)}</span><span class="lc-sym">${esc(p.symbol ?? '')}</span></div>
      <div class="lc-nums"><span>cap <b>${money(p.mcap_usd)}</b></span><span>TVL <b>${money(p.tvl_usd)}</b></span><span>ratio <b>${p.ratio.toFixed(2)}x</b></span></div>
      <div class="lc-cat">${esc(p.category ?? 'Uncategorised')} · ${esc(p.chains.slice(0, 3).join(', '))}</div>
    </div>`).join('');
  $('live').innerHTML = `
    <h2>Already launched — the comparables</h2>
    <p class="lede">These protocols record a token that already trades, so they are never ranked here.
    The board's category multiples are the geometric means of their market-cap / TVL ratios: the model's
    evidence, shown apart from its claims.</p>
    <div class="live-grid">${cards}</div>`;
}

/* ---------------------------------------------------------------- detail drawer */
function factor(label, value, note, frac, cls) {
  return `<div class="factor">
    <div class="f-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>
    <div class="bar"><i class="${cls}" style="width:${Math.round(frac * 100)}%"></i></div>
    <div class="f-note">${esc(note)}</div>
  </div>`;
}

/* The size factor, recomputed from the row's own TVL with the model's published
   formula — (TVL / $100M)^-0.08, rounded the way lib/model.ts rounds it — so the
   drawer's arithmetic multiplies out to the headline value exactly. */
function sizeFactor(r) {
  return Math.round(Math.pow(r.tvl_usd / 100_000_000, -0.08) * 1e4) / 1e4;
}

function whyText(r) {
  const v = r.valuation;
  const bits = [];
  bits.push(`<b>${esc(r.name)}</b> holds ${money(r.tvl_usd)} of TVL across ${r.chains.length || 'no reported'} chain${r.chains.length === 1 ? '' : 's'}.`);
  bits.push(`Its category, ${esc(r.category ?? 'uncategorised')}, prices launched tokens at a ${v.category_multiple.toFixed(2)}x market-cap / TVL multiple (geometric mean of ${v.category_comps} traded comparable${v.category_comps === 1 ? '' : 's'}).`);
  if (r.change_7d !== null) bits.push(`TVL moved ${pct(r.change_7d)} in seven days, a momentum factor of ${v.momentum_multiplier.toFixed(2)}x.`);
  else bits.push('The snapshot reports no 7-day trend, so momentum is neutral and confidence takes the cost.');
  if (r.age_days !== null) bits.push(`It has run ${ageText(r.age_days)} with no token recorded, a track-record factor of ${v.track_multiplier.toFixed(2)}x.`);
  else bits.push('No listing date is reported, so the track-record factor stays near neutral.');
  bits.push(`At ${money(r.tvl_usd)} of TVL the size factor is ${sizeFactor(r).toFixed(2)}x: the largest protocols launch at lower multiples than their smaller peers.`);
  bits.push(`Together: ${money(r.tvl_usd)} x ${v.category_multiple.toFixed(2)} x ${v.momentum_multiplier.toFixed(2)} x ${v.track_multiplier.toFixed(2)} x ${v.reach_multiplier.toFixed(2)} x ${sizeFactor(r).toFixed(2)} = <b>${money(r.implied_value_usd)} implied</b>, at confidence ${v.confidence}/100.`);
  return bits.join(' ');
}

/* A farm step arrives as one string whose tail carries its cost and time ("… Cost: … Time: …").
   Split that tail onto its own quiet line so the plan scans as actions first, logistics second. */
function stepHtml(s) {
  const at = s.indexOf(' Cost: ');
  if (at < 0) return `<li><p class="step-main">${esc(s)}</p></li>`;
  const main = s.slice(0, at);
  const meta = esc(s.slice(at + 1)).replace(/^(Cost:)/, '<b>$1</b>').replace(/ (Time:)/, ' · <b>$1</b>');
  return `<li><p class="step-main">${esc(main)}</p><p class="step-meta">${meta}</p></li>`;
}

function openDetail(slug) {
  const r = D.rows.find((x) => x.slug === slug);
  if (!r) return;
  const v = r.valuation;
  const badge = r.watchlist ? '<span class="pill">on the snapshot watchlist</span>' : '<span class="pill early">early — below the $50M floor</span>';
  $('drawer').innerHTML = `
    <button class="close" id="d-close" aria-label="Close detail">×</button>
    <h2>${esc(r.name)}</h2>
    <p class="d-sub">${badge}<span class="pill cat">${esc(r.category ?? 'Uncategorised')}</span> rank #${r.rank} of ${D.board_size}</p>
    <div class="d-hero">
      <span class="h-label">Implied launch value</span>
      <b>${money(r.implied_value_usd)}</b>
      <span class="h-sub">radar score ${v.radar_score}/100 · confidence ${v.confidence}/100</span>
    </div>
    <div class="kpis">
      <div class="kpi"><b>${money(r.tvl_usd)}</b><span>TVL</span></div>
      <div class="kpi"><b>${pct(r.change_7d)}</b><span>TVL, 7 days</span></div>
      <div class="kpi"><b>${ageText(r.age_days)}</b><span>track record</span></div>
    </div>
    <h3>Why it ranks here</h3>
    <p class="why">${whyText(r)}</p>
    ${factor('Category multiple', v.category_multiple.toFixed(2) + 'x', `geometric mean of ${v.category_comps} traded comparable${v.category_comps === 1 ? '' : 's'}, shrunk toward the global centre`, v.category_multiple / 3, '')}
    ${factor('Momentum', v.momentum_multiplier.toFixed(2) + 'x', 'the 7-day TVL change, damped into a 0.60-1.80 band', (v.momentum_multiplier - 0.6) / 1.2, v.momentum_multiplier >= 1 ? 'hot' : 'cold')}
    ${factor('Track record', v.track_multiplier.toFixed(2) + 'x', 'time running with no token recorded, up to four years', (v.track_multiplier - 0.78) / 0.42, '')}
    ${factor('Reach', v.reach_multiplier.toFixed(2) + 'x', `${r.chains.length} chain(s): ${esc(r.chains.join(', ') || 'none reported')}`, (v.reach_multiplier - 1) / 0.35, '')}
    ${factor('Size', sizeFactor(r).toFixed(2) + 'x', '(TVL / $100M)^-0.08 — giants launch at lower multiples than their smaller peers', Math.min(1, Math.max(0, (sizeFactor(r) - 0.65) / 0.65)), '')}
    <h3>Farm plan</h3>
    <ol class="plan">${r.farm_steps.map(stepHtml).join('')}</ol>`;
  $('drawer').hidden = false;
  $('scrim').hidden = false;
  $('d-close').addEventListener('click', closeDetail);
}

function closeDetail() {
  $('drawer').hidden = true;
  $('scrim').hidden = true;
}

/* ---------------------------------------------------------------- wiring */
function fillSelect(el, values, allLabel) {
  el.innerHTML = `<option value="">${esc(allLabel)}</option>` + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
}

function applyHash() {
  // Deep links: #p=<slug> opens a detail, #cat=, #chain=, #watch=1 and #q= set the filters.
  // The screenshot pass uses them; a reader can share them too.
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (h.get('cat')) { state.category = h.get('cat'); $('f-category').value = state.category; }
  if (h.get('chain')) { state.chain = h.get('chain'); $('f-chain').value = state.chain; }
  if (h.get('watch') === '1') { state.watch = true; $('f-watch').checked = true; }
  if (h.get('q')) { state.q = h.get('q'); $('q').value = state.q; }
  if (h.get('sort')) { state.sort = h.get('sort'); $('f-sort').value = state.sort; }
  renderBoard();
  if (h.get('p')) openDetail(h.get('p'));
}

function init() {
  renderStats();
  renderProof();
  renderMethod();
  const categories = [...new Set(D.rows.map((r) => r.category).filter(Boolean))].sort();
  const chains = [...new Set(D.rows.flatMap((r) => r.chains))].sort();
  fillSelect($('f-category'), categories, 'All categories');
  fillSelect($('f-chain'), chains, 'All chains');
  $('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
  $('f-category').addEventListener('change', (e) => { state.category = e.target.value; renderBoard(); });
  $('f-chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  $('f-sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
  $('f-watch').addEventListener('change', (e) => { state.watch = e.target.checked; renderBoard(); });
  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.dataset.slug);
  });
  $('rows').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.dataset.slug);
  });
  $('leaders').addEventListener('click', (e) => {
    const card = e.target.closest('[data-slug]');
    if (card) openDetail(card.dataset.slug);
  });
  $('leaders').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const card = e.target.closest('[data-slug]');
    if (card) openDetail(card.dataset.slug);
  });
  $('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });
  renderLive();
  $('foot').innerHTML = `
    <p><b>Launch Radar</b> · model ${esc(D.model_version)} · data: ${esc(D.source)} · snapshot as of ${esc(D.as_of)}.</p>
    <p>An implied value is this board's own claim about what a launch would be worth if the protocol's
    record stayed as the snapshot found it; it is not a prediction that a token will be issued, or when.
    Protocols are described as recording no token, because a data record is not proof none exists.
    Farm plans are starting points for a reader's own research, not financial advice.</p>`;
  applyHash();
}

init();
