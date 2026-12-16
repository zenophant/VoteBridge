'use strict';
/* VoteBridge Admin — Report list + report review page */

async function pageReports() {
  const f = F.reports;
  const o = await loadOpts();
  const lgaList = f.state ? (o.lgas[f.state] || []) : [...new Set(Object.values(o.lgas).flat())].sort();
  view(`
  <div class="page-head"><h1>Report Management</h1>${exportBtn('expReports')}</div>
  <div class="card">
    <div class="filters" style="margin-bottom:0">
      <label>Search<input id="fq" value="${esc(f.q)}" placeholder="Reference, polling unit, location, barrier"></label>
      <label>Status<select id="fstatus">${opts(pairs(REPORT_STATUS), f.status, 'All')}</select></label>
      <label>Source<select id="fchannel">${opts(pairs(CHANNEL), f.channel, 'All')}</select></label>
      <label>Priority<select id="fprio">${opts([['normal', 'Normal'], ['urgent', 'Urgent']], f.priority, 'All')}</select></label>
      <button class="btn" id="fmore" type="button">More filters</button>
    </div>
    <div class="filters ${(f.barrier || f.state || f.lga || f.assigned || f.from || f.to) ? '' : 'hidden'}" id="fadv" style="margin:12px 0 0">
      <label>Barrier<select id="fbarrier">${opts(o.barriers.map(b => [b, pretty(b)]), f.barrier, 'All')}</select></label>
      <label>State<select id="fstate">${opts(o.states.map(s => [s, s]), f.state, 'All')}</select></label>
      <label>LGA<select id="flga">${opts(lgaList.map(s => [s, s]), f.lga, 'All')}</select></label>
      <label>Assigned<select id="fassigned">${opts([['me', 'Assigned to me'], ['none', 'Unassigned']], f.assigned, 'Anyone')}</select></label>
      <label>From<input type="date" id="ffrom" value="${esc(f.from)}"></label>
      <label>To<input type="date" id="fto" value="${esc(f.to)}"></label>
      <button class="btn" id="fclear" type="button">Clear filters</button>
    </div>
  </div>
  <div class="card" id="rlist"><div class="empty">Loading…</div></div>`);

  const bind = (id, key, ev = 'change') => { $(id).addEventListener(ev, e => { f[key] = e.target.value; f.page = 0; if (key === 'state') f.lga = ''; if (key === 'state') return pageReports(); loadReports(); }); };
  bind('#fstatus', 'status'); bind('#fchannel', 'channel'); bind('#fbarrier', 'barrier'); bind('#fstate', 'state'); bind('#flga', 'lga');
  bind('#fprio', 'priority'); bind('#fassigned', 'assigned'); bind('#ffrom', 'from'); bind('#fto', 'to');
  $('#fmore').onclick = () => $('#fadv').classList.toggle('hidden');
  $('#fq').addEventListener('input', debounce(e => { f.q = e.target.value; f.page = 0; loadReports(); }, 350));
  $('#fclear').onclick = () => { F.reports = { q: '', status: '', channel: '', barrier: '', state: '', lga: '', priority: '', assigned: '', from: '', to: '', page: 0 }; pageReports(); };
  $('#expReports').onclick = async () => { const or = await reportsOr(); return runExport('reports',
    ['Reference', 'Polling unit code', 'Polling unit', 'State', 'LGA', 'Barrier', 'Source', 'Status', 'Priority', 'Submitted', 'Assigned to', 'Description'],
    () => reportsQuery('reference_code,barrier_type,channel,status,priority,created_at,assigned_to,description_en,description,polling_units%INNER%(code,name,state,lga)', undefined, or),
    r => [r.reference_code, r.polling_units?.code, r.polling_units?.name, r.polling_units?.state, r.polling_units?.lga, pretty(r.barrier_type), (CHANNEL[r.channel] || [pretty(r.channel)])[0], (REPORT_STATUS[r.status] || [pretty(r.status)])[0], pretty(r.priority), iso(r.created_at), r.assigned_to ? pname(r.assigned_to) : '', r.description_en || r.description || '']); };
  await loadReports();
}

/* the free-text search needs a lookup first; keep it separate so the query builder itself stays synchronous */
async function reportsOr() {
  const text = cleanQ(F.reports.q);
  if (!text) return null;
  const { data: pus } = await sb.from('polling_units').select('id').or(`code.ilike.%${text}%,name.ilike.%${text}%,lga.ilike.%${text}%,state.ilike.%${text}%,address.ilike.%${text}%`).limit(200);
  const ids = (pus || []).map(x => x.id);
  let or = `reference_code.ilike.%${text}%,barrier_type.ilike.%${text}%`;
  if (ids.length) or += `,polling_unit_id.in.(${ids.join(',')})`;
  return or;
}
/* one place that applies the list filters (used by the table and by Export CSV) */
function reportsQuery(select, opts, or) {
  const f = F.reports;
  const inner = f.state || f.lga;
  let q = sb.from('barrier_reports').select(select.replace('%INNER%', inner ? '!inner' : ''), opts);
  if (f.status) q = q.eq('status', f.status);
  if (f.channel) q = q.eq('channel', f.channel);
  if (f.barrier) q = q.eq('barrier_type', f.barrier);
  if (f.priority) q = q.eq('priority', f.priority);
  if (f.state) q = q.eq('polling_units.state', f.state);
  if (f.lga) q = q.eq('polling_units.lga', f.lga);
  if (f.assigned === 'me') q = q.eq('assigned_to', me.id);
  if (f.assigned === 'none') q = q.is('assigned_to', null);
  if (f.from) q = q.gte('created_at', new Date(f.from + 'T00:00:00').toISOString());
  if (f.to) q = q.lte('created_at', new Date(f.to + 'T23:59:59').toISOString());
  if (or) q = q.or(or);
  return q.order('created_at', { ascending: false });
}

async function loadReports() {
  const f = F.reports;
  const box = $('#rlist');
  if (!box) return;
  try {
    const or = await reportsOr();
    let q = reportsQuery(`id,reference_code,reporter_id,channel,barrier_type,status,priority,created_at,assigned_to,evidence_url,polling_units%INNER%(code,name,state,lga),evidence(count),ai_analyses(count)`, { count: 'exact' }, or);
    q = q.range(f.page * PAGE, f.page * PAGE + PAGE - 1);
    const { data, count } = await must(q);

    const rowsHtml = data.map(r => {
      const evN = (r.evidence?.[0]?.count || 0) || (r.evidence_url ? 1 : 0);
      const aiN = r.ai_analyses?.[0]?.count || 0;
      return `<tr class="click" data-href="#/reports/${r.id}">
        <td class="mono"><b>${esc(r.reference_code)}</b><br><span class="muted small">${evN ? evN + ' file' + (evN > 1 ? 's' : '') : 'Text only'}${aiN ? ' · AI' : ''}</span></td>
        <td>${esc(r.polling_units?.name || '—')}<br><span class="muted small">${r.polling_units ? esc(r.polling_units.lga) + ', ' + esc(r.polling_units.state) : ''}</span></td>
        <td>${esc(pretty(r.barrier_type))}</td>
        <td>${r.channel ? bChannel(r.channel) : '—'}</td>
        <td>${bStatus(r.status)}${r.priority === 'urgent' ? ' ' + bPrio('urgent') : ''}</td>
        <td class="small">${fmtDT(r.created_at)}</td>
        <td>${r.assigned_to ? esc(pname(r.assigned_to)) : '<span class="muted">Unassigned</span>'}</td>
      </tr>`;
    }).join('');
    box.innerHTML = `<div class="table-wrap"><table style="min-width:760px"><thead><tr><th>Reference</th><th>Polling unit</th><th>Barrier</th><th>Source</th><th>Status</th><th>Submitted</th><th>Assigned</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="7" class="empty">No reports match these filters</td></tr>'}</tbody></table></div>${pager(count || 0, f.page)}`;
    bindList(box, p => { f.page = p; loadReports(); });
  } catch (e) {
    box.innerHTML = `<div class="error">${esc(e.message || e)}</div>`;
  }
}

/* =========================================================
   REPORT DETAIL / REVIEW
   ========================================================= */
async function signedUrl(path) {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  if (CONFIG.EVIDENCE_SOURCE === 'cloudinary' && CONFIG.CLOUDINARY_CLOUD) {
    const kind = /\.(mp3|ogg|opus|m4a|wav|mp4|webm|mov)$/i.test(path) ? 'video' : 'image';
    return `https://res.cloudinary.com/${CONFIG.CLOUDINARY_CLOUD}/${kind}/upload/${path}`;
  }
  const { data, error } = await sb.storage.from(CONFIG.EVIDENCE_BUCKET).createSignedUrl(path, 3600);
  return error ? null : data.signedUrl;
}

function isEmpty(v) { return v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length); }
function renderValue(v, d = 0) {
  if (v == null || v === '') return '<span class="muted">—</span>';
  if (Array.isArray(v)) return v.length ? `<ul>${v.map(x => `<li>${renderValue(x, d + 1)}</li>`).join('')}</ul>` : '<span class="muted">None</span>';
  if (typeof v === 'object') {
    const k = Object.keys(v);
    if (!k.length) return '<span class="muted">—</span>';
    if (d > 3) return `<code>${esc(JSON.stringify(v))}</code>`;
    return `<dl>${k.map(x => `<dt>${esc(pretty(x))}</dt><dd>${renderValue(v[x], d + 1)}</dd>`).join('')}</dl>`;
  }
  return esc(v);
}
function renderAI(a) {
  const sec = (t, v) => isEmpty(v) ? '' : `<h3>${t}</h3>${renderValue(v)}`;
  return `<div class="ai-block" style="border-top:1px solid var(--line);padding-top:10px;margin-top:10px">
    <div class="small muted">${esc(a.model_name || 'AI model')} · ${fmtDT(a.created_at)}</div>
    ${sec('Findings', a.findings)}${sec('Evidence quality', a.quality_assessment)}${sec('Missing evidence', a.missing_evidence)}${sec('Suggestions for the reviewer', a.recommendations)}
    ${isEmpty(a.findings) && isEmpty(a.quality_assessment) && isEmpty(a.missing_evidence) && isEmpty(a.recommendations) ? '<div class="muted">This analysis has no content.</div>' : ''}
  </div>`;
}

async function pageReport(id) {
  const { data: r0 } = await must(sb.from('barrier_reports').select('*,polling_units(*)').eq('id', id).maybeSingle());
  if (!r0) { view(`<div class="card">Report not found. <a href="#/reports">Back to reports</a></div>`); return; }
  let r = r0;
  const loadDyn = () => Promise.all([
    must(sb.from('review_decisions').select('*').eq('report_id', id).order('created_at', { ascending: false })),
    must(sb.from('barrier_cases').select('id,case_reference,status').eq('report_id', id)),
    must(sb.from('audit_logs').select('*').eq('entity_type', 'barrier_reports').eq('entity_id', id).order('created_at', { ascending: false }).limit(50))
  ]);
  const [ev, dyn] = await Promise.all([must(sb.from('evidence').select('*').eq('report_id', id).order('created_at')), loadDyn()]);
  let [decs, cases, audit] = dyn;
  const evids = ev.data;
  const evIds = evids.map(e => e.id);
  const aiQ = sb.from('ai_analyses').select('*').order('created_at', { ascending: false });
  const ai = await must(evIds.length ? aiQ.or(`report_id.eq.${id},evidence_id.in.(${evIds.join(',')})`) : aiQ.eq('report_id', id));
  const urls = await Promise.all(evids.map(e => signedUrl(e.storage_path)));
  const legacyUrl = (!evids.length && r.evidence_url) ? await signedUrl(r.evidence_url) : null;
  const pu = r.polling_units;
  const desc = r.description_en || r.description || '';

  const evHtml = evids.map((e, i) => {
    const u = urls[i];
    let body;
    if (!u) body = '<div class="error" style="margin:8px">Could not load this file. Check the bucket name in config.js and storage permissions.</div>';
    else if (e.media_type === 'image') body = `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Evidence image" loading="lazy"></a>`;
    else if (e.media_type === 'audio') body = `<div style="padding:10px"><audio controls src="${esc(u)}"></audio></div>`;
    else if (e.media_type === 'video') body = `<video controls src="${esc(u)}"></video>`;
    else body = `<div style="padding:10px"><a href="${esc(u)}" target="_blank" rel="noopener">Open ${esc(e.media_type)} file</a></div>`;
    return `<figure>${body}<figcaption>${esc(pretty(e.media_type))} · ${fmtDT(e.created_at)}${e.caption ? '<br>' + esc(e.caption) : ''}</figcaption></figure>`;
  }).join('') + (legacyUrl ? `<figure><a href="${esc(legacyUrl)}" target="_blank" rel="noopener"><img src="${esc(legacyUrl)}" alt="Evidence image"></a><figcaption>Attached to report</figcaption></figure>` : '');

  view(`
  ${backLink('#/reports', 'Back to reports')}
  <div class="page-head" id="rhead"></div>
  <div class="grid split">
    <div class="grid">
      <div class="card"><h2>Report</h2>
        <dl class="kv">
          <dt>Reported issue</dt><dd>${esc(desc || '—')}${desc ? ' ' + copyBtn(desc, 'description') : ''}</dd>
          ${r.original_language && r.description && r.description_en && r.description !== r.description_en ? `<dt>Original (${esc(r.original_language)})</dt><dd>${esc(r.description)}</dd>` : ''}
          <dt>Barrier type</dt><dd>${esc(pretty(r.barrier_type))}</dd>
          <dt>Polling unit</dt><dd>${pu ? `<a href="#/units/${pu.id}">${esc(pu.name)}</a> <span class="muted mono">(${esc(pu.code)})</span> ${copyBtn(pu.code, 'polling unit code')}` : '—'}</dd>
          <dt>Location</dt><dd>${pu ? esc([pu.address, pu.ward, pu.lga, pu.state].filter(Boolean).join(', ')) : '—'}</dd>
          <dt>Submitted by</dt><dd>${r.reporter_id ? 'Protected user · ' + esc(short(r.reporter_id).slice(0, 6)) : 'Anonymous'}</dd>
        </dl>
      </div>
      <div class="card"><h2>Evidence</h2>
        ${evHtml ? `<div class="evid">${evHtml}</div>` : '<div class="empty">No evidence files attached. This is a text-only report.</div>'}
      </div>
      <div class="card"><h2>AI analysis</h2>
        <div class="note ai">AI helps the reviewer. It is not verification. A human decides.</div>
        ${ai.data.length ? ai.data.map(renderAI).join('') : '<div class="empty">No AI analysis for this report yet.</div>'}
      </div>
    </div>
    <div class="grid">
      <div class="card"><h2>Reviewer decision</h2><div id="rdec"></div></div>
      <div class="card"><h2>Assignment</h2>
        <div class="form">
          <label>Assigned reviewer<select id="assignSel">${staffOpts(r.assigned_to, 'Unassigned')}</select></label>
          <label>Priority<select id="prioSel">${opts([['normal', 'Normal'], ['urgent', 'Urgent']], r.priority)}</select></label>
        </div>
      </div>
      <div class="card"><h2>Case follow-up</h2><div id="rcase"></div></div>
      <div class="card"><h2>Audit history</h2><div id="histBox"></div></div>
    </div>
  </div>`);

  /* ----- pieces that update in place ----- */
  function renderHead() {
    $('#rhead').innerHTML = `<div><div class="head-line"><h1 class="mono" style="font-size:22px">${esc(r.reference_code)}</h1>${copyBtn(r.reference_code, 'reference')}${bStatus(r.status)}${bPrio(r.priority)}${r.channel ? bChannel(r.channel) : ''}</div>
      <div class="muted">${esc(pretty(r.barrier_type))} · submitted ${fmtDT(r.created_at)}</div></div>`;
  }
  function renderHist() {
    const history = [
      ...decs.data.map(d => ({ t: d.created_at, title: 'Decision: ' + (DECISIONS.find(x => x.v === d.decision)?.t || pretty(d.decision)), by: d.reviewer_id, body: d.notes ? esc(d.notes) : '' })),
      ...audit.data.map(a => ({ t: a.created_at, title: 'Report ' + actionLabel(a.action).toLowerCase(), by: a.actor_id, body: auditSummary(a) }))
    ].sort((a, b) => new Date(b.t) - new Date(a.t));
    $('#histBox').innerHTML = history.length ? '<ul class="tl" id="hist"></ul>' : '<div class="empty">No review activity yet</div>';
    pagedList('#hist', history, h => `<li><div class="t">${esc(h.title)}</div><div class="m">${esc(pname(h.by))} · ${fmtDT(h.t)}</div>${h.body ? `<div>${h.body}</div>` : ''}</li>`, 4);
  }
  function renderDec() {
    const box = $('#rdec');
    if (r.status === 'resolved') { box.innerHTML = '<div class="note">This report is resolved through a case. No further decisions needed.</div>'; return; }
    box.innerHTML = `<form id="decForm" class="form">
      <div class="choices">${DECISIONS.map(d => `<label class="choice"><input type="radio" name="decision" value="${d.v}"><span><b>${esc(d.t)}</b><small>${esc(d.d)}</small></span></label>`).join('')}</div>
      <label>Notes / reason<textarea id="decNotes" placeholder="Why this decision?"></textarea></label>
      <button class="btn btn-primary" id="decBtn" type="submit">Record decision</button></form>`;
    const dec = $('#decForm');
    dec.onsubmit = async e => {
      e.preventDefault();
      const choice = new FormData(dec).get('decision');
      if (!choice) return toast('Choose a decision first', true);
      const notes = $('#decNotes').value.trim();
      const label = DECISIONS.find(x => x.v === choice).t;
      if (!await confirmBox('Record this decision?', `${label}. This is saved to the audit history.`, 'Record decision')) return;
      const { error } = await sb.rpc('record_review_decision', { p_report_id: id, p_decision: choice, p_notes: notes });
      if (error) return toast(error.message, true);
      toast('Decision recorded');
      await refresh();
    };
  }
  function renderCase() {
    const activeCase = cases.data.find(c => ['open', 'in_progress'].includes(c.status));
    $('#rcase').innerHTML = (cases.data.length ? cases.data.map(c => `<div class="row" style="display:flex;justify-content:space-between;padding:6px 0"><span><a href="#/cases/${c.id}" class="mono">${esc(c.case_reference)}</a> ${copyBtn(c.case_reference, 'case reference')}</span>${bCase(c.status)}</div>`).join('') : '') +
      (r.status === 'verified' && !activeCase ? `<form id="caseForm" class="form" style="margin-top:8px">
        <label>Planned corrective action (optional)<textarea id="caseAction" placeholder="What needs to happen?"></textarea></label>
        <button class="btn btn-primary" type="submit">Create case</button></form>` : (!cases.data.length ? '<div class="muted small">A case can be created once a reviewer confirms the barrier.</div>' : ''));
    const cf = $('#caseForm');
    if (cf) cf.onsubmit = async e => {
      e.preventDefault();
      const { error } = await sb.rpc('create_case_from_report', { p_report_id: id, p_corrective_action: $('#caseAction').value });
      if (error) return toast(error.message, true);
      toast('Case created');
      await refresh();
    };
  }
  function renderAll() { renderHead(); renderDec(); renderCase(); renderHist(); }
  async function refresh() {
    const [{ data: row }, d] = await Promise.all([must(sb.from('barrier_reports').select('*').eq('id', id).maybeSingle()), loadDyn()]);
    if (row) r = { ...r, ...row };
    [decs, cases, audit] = d;
    $('#assignSel').value = r.assigned_to || '';
    $('#prioSel').value = r.priority || 'normal';
    renderAll();
  }
  $('#assignSel').onchange = async e => {
    const { error } = await sb.rpc('assign_report', { p_report_id: id, p_assignee: e.target.value || null });
    if (error) { e.target.value = r.assigned_to || ''; return toast(error.message, true); }
    toast('Assignment updated'); await refresh();
  };
  $('#prioSel').onchange = async e => {
    const { error } = await sb.from('barrier_reports').update({ priority: e.target.value }).eq('id', id);
    if (error) { e.target.value = r.priority || 'normal'; return toast(error.message, true); }
    toast('Priority updated'); await refresh();
  };
  renderAll();
}
