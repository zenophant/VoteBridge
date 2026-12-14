'use strict';
/* VoteBridge Admin Dashboard — vanilla JS + Supabase (Phase 1) */

const sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const PAGE = CONFIG.PAGE_SIZE || 25;
let me = null;
let people = {};
let peopleList = [];

/* ---------- realtime ---------- */
let RT_HANDLERS = [];
let rtChannel = null;
function onRealtime(fn) { RT_HANDLERS.push(fn); }
function handleRT(table, payload) {
  RT_HANDLERS.forEach(fn => { try { fn(table, payload); } catch (e) { console.error(e); } });
  if (table === 'barrier_reports' && payload.eventType === 'INSERT') toast('New report ' + (payload.new?.reference_code || ''));
  if (table === 'assistance_requests' && payload.eventType === 'INSERT') toast('New assistance request');
}
function startRealtime() {
  stopRealtime();
  try {
    rtChannel = sb.channel('vb-live');
    ['wa_messages', 'wa_conversations', 'barrier_reports', 'assistance_requests'].forEach(t =>
      rtChannel.on('postgres_changes', { event: '*', schema: 'public', table: t }, p => handleRT(t, p)));
    rtChannel.subscribe(status => { LIVE.ws = status === 'SUBSCRIBED'; paintLive(); });
  } catch (e) { console.warn('Realtime unavailable', e); }
}
function stopRealtime() { if (rtChannel) { try { sb.removeChannel(rtChannel); } catch (e) { /* ignore */ } rtChannel = null; } LIVE.ws = false; LIVE.ok = 0; paintLive(); }

/* ---------- LIVE label + automatic refresh every 5 seconds ---------- */
const LIVE = { ws: false, ok: 0, err: false, static: true };
let ROUTE_ID = 0;
function paintLive() {
  const el = $('#rtDot'); if (!el) return;
  const on = !LIVE.err && (LIVE.static || LIVE.ws || (LIVE.ok && Date.now() - LIVE.ok < 15000));
  el.classList.toggle('on', !!on); el.classList.toggle('off', !on);
  const b = el.querySelector('b'), sm = el.querySelector('small');
  if (b) b.textContent = on ? 'LIVE' : 'OFFLINE';
  if (sm) { const ago = LIVE.ok ? Math.floor((Date.now() - LIVE.ok) / 1000) : null; sm.textContent = on && ago != null ? (ago < 2 ? 'updated now' : 'updated ' + ago + 's ago') : ''; }
  el.title = on ? 'Live: this page updates by itself every 5 seconds. No need to refresh.' : 'Offline: cannot reach the server. Trying again…';
}
function liveMark(ok) { if (ok) { LIVE.ok = Date.now(); LIVE.err = false; } else LIVE.err = true; paintLive(); }
setInterval(paintLive, 1000);
/* Runs fn every `ms` while this page is open and the tab is visible. fn(alive) must throw on network errors.
   It pauses while a dialog is open so it never changes what you are typing into. Stops by itself when you leave the page. */
function livePoll(fn, ms = 5000) {
  const rid = ROUTE_ID; let busy = false;
  LIVE.static = false; liveMark(true);
  const alive = () => rid === ROUTE_ID;
  const tick = async () => {
    if (!alive() || busy || document.hidden) return;
    const m = $('#modal'); if ((m && !m.classList.contains('hidden')) || document.querySelector('.confirm-ov')) return;
    busy = true;
    try { await fn(alive); if (alive()) liveMark(true); } catch (e) { if (alive()) liveMark(false); } finally { busy = false; }
  };
  const t = setInterval(tick, ms);
  const onVis = () => { if (!document.hidden) tick(); };
  document.addEventListener('visibilitychange', onVis);
  const nudge = debounce(tick, 600);
  onRealtime(() => nudge());
  onCleanup(() => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); });
  return tick;
}
/* Cheap counts used to decide whether Overview / Analytics need redrawing */
async function liveCounts() {
  const c = (t, fn) => { let q = sb.from(t).select('id', { count: 'exact', head: true }); if (fn) q = fn(q); return q.then(r => { if (r.error) throw r.error; return r.count || 0; }); };
  return (await Promise.all([
    c('barrier_reports'), c('barrier_reports', q => q.in('status', ['submitted', 'under_review'])), c('barrier_reports', q => q.in('status', ['verified', 'resolved'])),
    c('barrier_reports', q => q.eq('priority', 'urgent')), c('barrier_cases'), c('barrier_cases', q => q.eq('status', 'resolved')),
    c('assistance_requests'), c('assistance_requests', q => q.in('status', ['received', 'reviewing', 'contact_needed', 'in_progress'])),
    c('accessibility_assessments'), c('accessibility_observations'), c('polling_units'), c('review_decisions'), c('case_events')
  ])).join('-');
}
/* Redraw a whole page only when something changed (and at least every 30 seconds) */
function livePage(redraw) {
  let last = null, n = 0;
  livePoll(async alive => {
    const sig = await liveCounts(); n++;
    if (last === null) { last = sig; return; }
    if (sig !== last || n % 6 === 0) { last = sig; await redraw(alive); }
  });
}

/* "Show more" for long lists: draws `step` items at a time into the element */
function pagedList(sel, items, render, step = 5) {
  const el = $(sel); if (!el) return;
  let shown = 0;
  if (el.nextElementSibling && el.nextElementSibling.dataset.more === sel) el.nextElementSibling.remove();
  el.innerHTML = '';
  const btn = document.createElement('button');
  btn.dataset.more = sel;
  btn.type = 'button'; btn.className = 'btn btn-sm'; btn.style.marginTop = '8px';
  const draw = () => {
    const next = items.slice(shown, shown + step);
    el.insertAdjacentHTML('beforeend', next.map(render).join(''));
    shown += next.length;
    btn.style.display = shown >= items.length ? 'none' : '';
    btn.textContent = 'Show more (' + (items.length - shown) + ')';
  };
  btn.onclick = draw;
  el.after(btn); draw();
}

/* read the message out of a failed Edge Function call */
async function fnError(error) {
  if (error && (error.name === 'FunctionsFetchError' || /Failed to send a request/i.test(error.message || ''))) return 'Could not reach the edge function. It is most likely not deployed yet.';
  try { const j = await error.context.json(); return j.error || j.message || error.message; } catch (e) { return (error && error.message) || 'Request failed'; }
}

/* ---------- small utils ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pretty = s => s ? String(s).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : '—';
const fmtDT = d => d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const fmtD = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const pname = id => id ? (people[id] || 'Staff ' + String(id).slice(0, 6)) : '—';
const short = id => String(id || '').slice(0, 8);
const trunc = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '…' : s; };
const cleanQ = q => String(q || '').replace(/[,()%*\\]/g, ' ').trim();
const dayKey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const view = html => { $('#view').innerHTML = html; };
const opts = (pairs, sel, blank) => (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') +
  pairs.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
const staffOpts = (sel, blank) => opts(peopleList.map(p => [p.id, (p.full_name || 'Unnamed') + (p.role === 'admin' ? ' (admin)' : '')]), sel, blank);

async function must(promise) {
  const r = await promise;
  if (r.error) throw r.error;
  return r;
}

let toastT;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.add('hidden'), isErr ? 6000 : 3000);
}
function openModal(title, html) { $('#modalTitle').textContent = title; $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }

/* ---------- labels ---------- */
const mk = map => key => { const [l, c] = map[key] || [pretty(key), 'gray']; return `<span class="badge b-${c}">${esc(l)}</span>`; };
const REPORT_STATUS = { submitted: ['New', 'blue'], under_review: ['Under review', 'amber'], evidence_needed: ['Evidence needed', 'orange'], verified: ['Confirmed', 'green'], rejected: ['Rejected', 'red'], inconclusive: ['Inconclusive', 'gray'], resolved: ['Resolved', 'teal'] };
const CASE_STATUS = { open: ['Open', 'blue'], in_progress: ['In progress', 'amber'], resolved: ['Resolved', 'green'], closed: ['Closed', 'gray'] };
const ASSIST_STATUS = { received: ['Received', 'blue'], reviewing: ['Reviewing', 'amber'], contact_needed: ['Contact needed', 'orange'], info_provided: ['Info provided', 'teal'], in_progress: ['In progress', 'amber'], fulfilled: ['Fulfilled', 'green'], closed: ['Closed', 'gray'] };
const OBS_STATUS = { unassessed: ['Unassessed', 'gray'], reported: ['Reported', 'blue'], ai_flagged: ['AI flagged', 'purple'], verified: ['Human-reviewed', 'green'], rejected: ['Rejected', 'red'] };
const ASSESS_STATUS = { unassessed: ['Unassessed', 'gray'], in_progress: ['Partially assessed', 'amber'], assessed: ['Assessed', 'blue'], verified: ['Verified', 'green'] };
const CHANNEL = { web: ['Web', 'blue'], whatsapp: ['WhatsApp', 'green'], other: ['Other', 'gray'] };
const bStatus = mk(REPORT_STATUS), bCase = mk(CASE_STATUS), bAssist = mk(ASSIST_STATUS), bObs = mk(OBS_STATUS), bAssess = mk(ASSESS_STATUS), bChannel = mk(CHANNEL);
const bPrio = p => p === 'urgent' ? '<span class="badge b-red">Urgent</span>' : '<span class="badge b-gray">Normal</span>';
const pairs = map => Object.entries(map).map(([k, v]) => [k, v[0]]);
const FEATURES = ['Entrance', 'Ramp', 'Pathway', 'Seating', 'Alternative entrance', 'Accessible toilet'];
const DECISIONS = [
  { v: 'verified', t: 'Confirm barrier', d: 'Evidence supports the reported barrier.' },
  { v: 'rejected', t: 'Reject', d: 'Not supported or not valid. Reason required.' },
  { v: 'inconclusive', t: 'Inconclusive', d: 'Cannot be confirmed either way. Reason required.' },
  { v: 'needs_more_evidence', t: 'Request more evidence', d: 'Records the request. It does not message the reporter automatically yet.' },
  { v: 'escalated', t: 'Escalate as urgent', d: 'Flags the report as urgent. Reason required.' }
];

const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  clip: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  help: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="4.93" y1="4.93" x2="9.17" y2="9.17"/><line x1="14.83" y1="14.83" x2="19.07" y2="19.07"/><line x1="14.83" y1="9.17" x2="19.07" y2="4.93"/><line x1="4.93" y1="19.07" x2="9.17" y2="14.83"/>',
  img: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  case: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  back: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6M9 6V4h6v2"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  up: '<polyline points="18 15 12 9 6 15"/>',
  down: '<polyline points="6 9 12 15 18 9"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M4.2 4.2l2.8 2.8M17 17l2.8 2.8M1 12h4M19 12h4M4.2 19.8L7 17M17 7l2.8-2.8"/>'
};
const icon = n => `<svg class="ic" viewBox="0 0 24 24">${ICONS[n] || ''}</svg>`;
const NAV = [
  { id: 'overview', label: 'Overview', icon: 'grid' },
  { id: 'reports', label: 'Report Management', icon: 'file' },
  { id: 'assessments', label: 'Accessibility Assessments', icon: 'clip' },
  { id: 'units', label: 'Polling Units', icon: 'pin' },
  { id: 'assistance', label: 'Assistance Requests', icon: 'help' },
  { id: 'evidence', label: 'Evidence & AI Analysis', icon: 'img' },
  { id: 'cases', label: 'Case Management', icon: 'case' },
  { id: 'whatsapp', label: 'WhatsApp Conversations', icon: 'chat' },
  { id: 'analytics', label: 'Analytics & Insights', icon: 'chart' },
  { id: 'team', label: 'Team & Reviewers', icon: 'users' },
  { id: 'audit', label: 'Audit Log', icon: 'shield' },
  { id: 'settings', label: 'Settings', icon: 'gear' }
];
const LOGO = '<svg viewBox="0 0 60 66" aria-hidden="true"><rect x="4" y="14" width="46" height="50" rx="5" fill="#0c2049"/><polyline points="12,26 29,44 54,4" fill="none" stroke="#fff" stroke-width="13"/><polyline points="12,26 29,44 54,4" fill="none" stroke="#14b8a6" stroke-width="8"/><path d="M14 64C14 50 40 50 40 64Z" fill="#fff"/></svg>';
const brandSide = '<img class="logo-full" src="VoteBridge_logo_v2_white.png" alt="VoteBridge"><img class="logo-icon" src="VoteBridge_icon_white.png" alt="VoteBridge">';
const brandLogin = '<img class="logo-login" src="VoteBridge_logo_v2.png" alt="VoteBridge">';

/* ---------- table helpers ---------- */
function pager(total, page) {
  const pages = Math.max(1, Math.ceil(total / PAGE));
  return `<div class="pager"><span class="muted small">${total} result${total === 1 ? '' : 's'} · page ${page + 1} of ${pages}</span><span><button class="btn btn-sm" data-pg="${page - 1}" ${page <= 0 ? 'disabled' : ''}>Previous</button> <button class="btn btn-sm" data-pg="${page + 1}" ${page + 1 >= pages ? 'disabled' : ''}>Next</button></span></div>`;
}
function bindList(el, onPage) {
  el.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => onPage(+b.dataset.pg));
  el.querySelectorAll('tr[data-href]').forEach(tr => tr.onclick = () => { location.hash = tr.dataset.href; });
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* ---------- state kept between visits ---------- */
const F = {
  reports: { q: '', status: '', channel: '', barrier: '', state: '', lga: '', priority: '', assigned: '', from: '', to: '', page: 0 },
  units: { q: '', state: '', page: 0 },
  assess: { status: '', page: 0 },
  assist: { q: '', status: '', page: 0 },
  cases: { status: '', page: 0 },
  audit: { type: '', page: 0 },
  evidence: { type: '', page: 0 },
  wa: { q: '', filter: 'all' }
};
let OPTS = null;
async function loadOpts() {
  if (OPTS) return OPTS;
  const [b, p] = await Promise.all([
    must(sb.from('barrier_reports').select('barrier_type').not('barrier_type', 'is', null).limit(5000)),
    must(sb.from('polling_units').select('state,lga').limit(10000))
  ]);
  const barriers = [...new Set(b.data.map(x => x.barrier_type))].sort();
  const states = [...new Set(p.data.map(x => x.state))].sort();
  const lgas = {};
  p.data.forEach(x => { (lgas[x.state] = lgas[x.state] || new Set()).add(x.lga); });
  OPTS = { barriers, states, lgas: Object.fromEntries(Object.entries(lgas).map(([k, v]) => [k, [...v].sort()])) };
  return OPTS;
}

/* ---------- auth + boot ---------- */
function showLogin(msg, view) {
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  loginView(view || 'signin');
  if (msg) loginMsg(view || 'signin', msg);
}
async function enter(user) {
  const { data: prof, error } = await sb.from('profiles').select('id,full_name,role').eq('id', user.id).maybeSingle();
  if (error || !prof || !['reviewer', 'admin'].includes(prof.role)) {
    await sb.auth.signOut();
    showLogin('This account does not have reviewer or admin access.');
    return;
  }
  me = { ...prof, email: user.email };
  const { data: staff } = await sb.from('profiles').select('id,full_name,role').in('role', ['reviewer', 'admin']);
  peopleList = staff || [];
  people = Object.fromEntries(peopleList.map(p => [p.id, p.full_name || 'Unnamed']));
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  startRealtime();
  if (typeof mountAssistant === 'function') mountAssistant();
  const dispName = me.full_name || me.email || 'Staff';
  const initials = dispName.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'S';
  $('#userAvatar').textContent = initials; $('#userAvatarLg').textContent = initials;
  $('#userName').textContent = dispName;
  $('#userRole').textContent = pretty(me.role);
  $('#userRole').dataset.role = me.role;
  $('#popName').textContent = dispName;
  $('#popEmail').textContent = me.email || '';
  $('#whoSide').textContent = (me.full_name || me.email || '') + ' · ' + pretty(me.role);
  $('#nav').innerHTML = NAV.map(n => n.soon
    ? `<div class="soon" title="Planned for Phase 2">${icon(n.icon)}<span>${esc(n.label)}</span><em class="pill">Soon</em></div>`
    : `<a href="#/${n.id}" data-id="${n.id}">${icon(n.icon)}<span>${esc(n.label)}</span></a>`).join('');
  if (!location.hash || location.hash === '#') location.hash = '#/overview';
  route();
}

function bindUI() {
  bindLogin();
  $('#sideBrand').innerHTML = brandSide;
  $('#signOut').onclick = async () => {
    $('#userPop').classList.add('hidden');
    if (!await confirmBox('Sign out?', 'You will need to sign in again to use the dashboard.', 'Sign out')) return;
    runCleanups(); stopRealtime(); if (typeof unmountAssistant === 'function') unmountAssistant(); await sb.auth.signOut(); me = null; location.hash = ''; showLogin();
  };
  const pop = $('#userPop'), chip = $('#userChip');
  const setPop = open => { pop.classList.toggle('hidden', !open); chip.setAttribute('aria-expanded', String(open)); };
  chip.onclick = e => { e.stopPropagation(); setPop(pop.classList.contains('hidden')); };
  document.addEventListener('click', e => { if (!$('#userMenu').contains(e.target)) setPop(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setPop(false); });
  $('#menuBtn').onclick = () => {
    if (window.innerWidth <= 900) document.body.classList.toggle('nav-open'); else document.body.classList.toggle('collapsed');
  };
  $('#overlay').onclick = () => document.body.classList.remove('nav-open');
  $('#modalClose').onclick = closeModal;
  $('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  $('#searchForm').onsubmit = e => {
    e.preventDefault();
    F.reports = { ...F.reports, q: $('#searchInput').value.trim(), page: 0 };
    if (location.hash === '#/reports') route(); else location.hash = '#/reports';
  };
  window.addEventListener('hashchange', route);
}

async function boot() {
  bindUI();
  const h = location.hash + location.search;
  const linkError = /error_code=otp_expired|error=access_denied/.test(h);
  const recovering = /[#&?]type=recovery\b/.test(h);
  sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') showLogin(null, 'newpass'); });
  const { data: { session } } = await sb.auth.getSession();   // also reads a reset link in the address bar
  if (linkError) { history.replaceState(null, '', location.pathname); return showLogin('That reset link has expired or was already used. Request a new one.', 'forgot'); }
  if (recovering) {
    history.replaceState(null, '', location.pathname);
    return session ? showLogin(null, 'newpass') : showLogin('That reset link is not valid any more. Request a new one.', 'forgot');
  }
  if (session) await enter(session.user); else showLogin();
}

/* ---------- router ---------- */
async function route() {
  if (!me) return;
  const [page, id] = location.hash.replace(/^#\/?/, '').split('/');
  const p = page || 'overview';
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.id === p));
  document.body.classList.remove('nav-open');
  RT_HANDLERS = [];
  runCleanups();
  ROUTE_ID++; LIVE.static = true; LIVE.ok = 0; LIVE.err = false; paintLive();
  view('<div class="empty">Loading…</div>');
  window.scrollTo(0, 0);
  try {
    if (p === 'overview') await pageOverview();
    else if (p === 'reports') id ? await pageReport(id) : await pageReports();
    else if (p === 'assessments') await pageAssessments();
    else if (p === 'units') id ? await pageUnit(id) : await pageUnits();
    else if (p === 'assistance') await pageAssistance();
    else if (p === 'cases') id ? await pageCase(id) : await pageCases();
    else if (p === 'evidence') await pageEvidence();
    else if (p === 'analytics') await pageAnalytics();
    else if (p === 'whatsapp') await pageWhatsapp(id);
    else if (p === 'team') await pageTeam();
    else if (p === 'audit') await pageAudit();
    else if (p === 'settings') await pageSettings();
    else location.hash = '#/overview';
  } catch (e) {
    console.error(e);
    view(`<div class="card error">Something went wrong: ${esc(e.message || e)}</div>`);
  }
}

