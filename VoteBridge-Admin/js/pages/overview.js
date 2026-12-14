'use strict';
/* VoteBridge Admin — Overview page */

function hbars(entries) {
  if (!entries.length) return '<div class="empty">No data yet</div>';
  const max = Math.max(1, ...entries.map(e => e[1]));
  return entries.map(([l, v]) => `<div class="hbar"><span class="lbl" title="${esc(l)}">${esc(l)}</span><span class="track"><span class="fill" style="display:block;width:${(v / max) * 100}%"></span></span><span class="v">${v}</span></div>`).join('');
}

async function pageOverview(alive) {
  const cnt = (t, fn) => {
    let q = sb.from(t).select('id', { count: 'exact', head: true });
    if (fn) q = fn(q);
    return must(q).then(r => r.count || 0);
  };
  const OPEN_STATUSES = ['submitted', 'under_review', 'evidence_needed'];
  const [total, pending, verified, resolvedCases, assist, assistOpen, assessed, all, recent, urgent] = await Promise.all([
    cnt('barrier_reports'),
    cnt('barrier_reports', q => q.in('status', ['submitted', 'under_review'])),
    cnt('barrier_reports', q => q.in('status', ['verified', 'resolved'])),
    cnt('barrier_cases', q => q.eq('status', 'resolved')),
    cnt('assistance_requests'),
    cnt('assistance_requests', q => q.in('status', ['received', 'reviewing', 'contact_needed', 'in_progress'])),
    must(sb.from('accessibility_assessments').select('polling_unit_id').in('status', ['assessed', 'verified']).limit(10000)),
    must(sb.from('barrier_reports').select('status,barrier_type,created_at,polling_units(lga,state)').order('created_at', { ascending: false }).limit(10000)),
    must(sb.from('barrier_reports').select('id,reference_code,channel,barrier_type,status,created_at,polling_units(name,code)').order('created_at', { ascending: false }).limit(6)),
    must(sb.from('barrier_reports').select('id,reference_code,barrier_type,status,created_at,polling_units(name,code)').eq('priority', 'urgent').in('status', OPEN_STATUSES).order('created_at', { ascending: true }).limit(6))
  ]);
  const puAssessed = new Set(assessed.data.map(a => a.polling_unit_id)).size;
  const rows = all.data;

  // activity: last 14 days
  const days = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); days.push(d); }
  const byDay = Object.fromEntries(days.map(d => [dayKey(d), 0]));
  rows.forEach(r => { const k = dayKey(new Date(r.created_at)); if (k in byDay) byDay[k]++; });
  const maxDay = Math.max(1, ...Object.values(byDay));
  const bars = days.map(d => { const v = byDay[dayKey(d)]; return `<div class="bar" title="${v} on ${fmtD(d)}"><em>${v || ''}</em><i style="height:${(v / maxDay) * 68}%"></i><span>${d.getDate()}</span></div>`; }).join('');

  const st = {}; rows.forEach(r => { st[r.status] = (st[r.status] || 0) + 1; });
  const statusEntries = Object.keys(REPORT_STATUS).map(k => [REPORT_STATUS[k][0], st[k] || 0]);
  const bt = {}; rows.forEach(r => { const k = r.barrier_type ? pretty(r.barrier_type) : 'Not specified'; bt[k] = (bt[k] || 0) + 1; });
  const barrierEntries = Object.entries(bt).sort((a, b) => b[1] - a[1]).slice(0, 8);

  // rule-based signals (NOT AI)
  const grp = {};
  rows.forEach(r => {
    if (!r.barrier_type || !r.polling_units) return;
    const k = r.polling_units.lga + '||' + r.polling_units.state + '||' + r.barrier_type;
    grp[k] = (grp[k] || 0) + 1;
  });
  const signals = Object.entries(grp).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => {
    const [lga, state, barrier] = k.split('||');
    return `<div class="signal"><div class="tag">PATTERN CHECK · RULE-BASED</div>${n} reports in ${esc(lga)}, ${esc(state)} mention “${esc(pretty(barrier).toLowerCase())}”. This may indicate a recurring concern. Review the individual reports before drawing conclusions.</div>`;
  }).join('');

  const reportRow = r => `<a class="row" href="#/reports/${r.id}"><span><b class="mono">${esc(r.reference_code)}</b><br><span class="muted small">${esc(r.polling_units?.name || 'Unknown polling unit')} · ${esc(pretty(r.barrier_type))}</span></span><span style="text-align:right">${bStatus(r.status)}<br><span class="muted small">${r.channel ? esc(CHANNEL[r.channel]?.[0] || r.channel) + ' · ' : ''}${fmtD(r.created_at)}</span></span></a>`;

  if (alive && !alive()) return;
  view(`
  <div class="page-head"><h1>Overview</h1><span class="muted small">Live data from the database</span></div>
  <div class="grid stats">
    <div class="card stat"><div class="l">Total reports</div><div class="n">${total}</div></div>
    <div class="card stat warn"><div class="l">Pending review</div><div class="n">${pending}</div></div>
    <div class="card stat ok"><div class="l">Verified barriers</div><div class="n">${verified}</div></div>
    <div class="card stat ok"><div class="l">Resolved cases</div><div class="n">${resolvedCases}</div></div>
    <div class="card stat blue"><div class="l">Assistance requests</div><div class="n">${assist}</div><div class="muted small">${assistOpen} open</div></div>
    <div class="card stat purple"><div class="l">Polling units assessed</div><div class="n">${puAssessed}</div></div>
  </div>
  <div class="grid cols-2">
    <div class="card"><h2>Reports · last 14 days</h2><div class="bars">${bars}</div></div>
    <div class="card"><h2>Report status</h2>${hbars(statusEntries)}</div>
    <div class="card"><h2>Priority queue</h2><div class="list">${urgent.data.length ? urgent.data.map(reportRow).join('') : '<div class="empty">No urgent cases waiting</div>'}</div></div>
    <div class="card"><h2>Recent submissions</h2><div class="list">${recent.data.length ? recent.data.map(reportRow).join('') : '<div class="empty">No reports yet</div>'}</div></div>
  </div>`);
  if (!alive) livePage(a => pageOverview(a));
}
