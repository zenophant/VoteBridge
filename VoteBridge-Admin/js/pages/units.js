'use strict';
/* VoteBridge Admin — Polling units pages */

const ASSESS_RANK = { unassessed: 0, in_progress: 1, assessed: 2, verified: 3 };

async function pageUnits() {
  const f = F.units;
  const o = await loadOpts();
  view(`
  <div class="page-head"><h1>Polling Units</h1><span class="head-line">${exportBtn('expUnits')}${me.role === 'admin' ? '<button class="btn" id="impPU" type="button" data-nobusy>Import CSV</button>' : ''}<button class="btn btn-primary" id="addPU">Add polling unit</button></span></div>
  <div class="card filters">
    <label>Search<input id="uq" value="${esc(f.q)}" placeholder="Code, name, LGA, ward, address"></label>
    <label>State<select id="ustate">${opts(o.states.map(s => [s, s]), f.state, 'All')}</select></label>
  </div>
  <div class="card" id="ulist"><div class="empty">Loading…</div></div>`);
  $('#uq').addEventListener('input', debounce(e => { f.q = e.target.value; f.page = 0; loadUnits(); }, 350));
  $('#ustate').onchange = e => { f.state = e.target.value; f.page = 0; loadUnits(); };
  $('#addPU').onclick = () => openUnitForm();
  if ($('#impPU')) $('#impPU').onclick = () => openImport('units');
  $('#expUnits').onclick = () => runExport('polling-units',
    ['Code', 'Name', 'State', 'LGA', 'Ward', 'Address', 'Latitude', 'Longitude', 'Data source'],
    () => { let q = sb.from('polling_units').select('*'); if (f.state) q = q.eq('state', f.state); const t = cleanQ(f.q); if (t) q = q.or(`code.ilike.%${t}%,name.ilike.%${t}%,lga.ilike.%${t}%,ward.ilike.%${t}%,address.ilike.%${t}%`); return q.order('state').order('lga').order('code'); },
    u => [u.code, u.name, u.state, u.lga, u.ward, u.address, u.latitude, u.longitude, u.data_source]);
  await loadUnits();
  livePoll(() => loadUnits(true));
}

async function loadUnits(soft) {
  const f = F.units, box = $('#ulist');
  try {
    let q = sb.from('polling_units').select('*', { count: 'exact' });
    if (f.state) q = q.eq('state', f.state);
    const t = cleanQ(f.q);
    if (t) q = q.or(`code.ilike.%${t}%,name.ilike.%${t}%,lga.ilike.%${t}%,ward.ilike.%${t}%,address.ilike.%${t}%`);
    q = q.order('state').order('lga').order('code').range(f.page * PAGE, f.page * PAGE + PAGE - 1);
    const { data, count } = await must(q);
    let best = {};
    if (data.length) {
      const { data: as } = await must(sb.from('accessibility_assessments').select('polling_unit_id,status').in('polling_unit_id', data.map(d => d.id)));
      as.forEach(a => { if (!(a.polling_unit_id in best) || ASSESS_RANK[a.status] > ASSESS_RANK[best[a.polling_unit_id]]) best[a.polling_unit_id] = a.status; });
    }
    { const sig = JSON.stringify([data, best, count, f.page]); if (soft && box._sig === sig) return; box._sig = sig; }
    box.innerHTML = `<div class="table-wrap"><table style="min-width:760px"><thead><tr><th>Code</th><th>Name</th><th>State</th><th>LGA</th><th>Ward</th><th>Accessibility data</th></tr></thead><tbody>
      ${data.map(u => `<tr class="click" data-href="#/units/${u.id}"><td class="mono"><b>${esc(u.code)}</b>${u.is_demo ? ' <span class="badge b-amber">Demo</span>' : ''}</td><td>${esc(u.name)}</td><td>${esc(u.state)}</td><td>${esc(u.lga)}</td><td>${esc(u.ward || '—')}</td><td>${best[u.id] ? bAssess(best[u.id]) : '<span class="badge b-gray">No assessment</span>'}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No polling units found</td></tr>'}
    </tbody></table></div>${pager(count || 0, f.page)}`;
    bindList(box, p => { f.page = p; loadUnits(); });
  } catch (e) { if (soft) throw e; box.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
}

function openUnitForm() {
  openModal('Add polling unit', `<form id="puForm" class="form">
    <div class="row2"><label>Code<input name="code" required></label><label>Name<input name="name" required></label></div>
    <div class="row2"><label>State<input name="state" required></label><label>LGA<input name="lga" required></label></div>
    <div class="row2"><label>Ward<input name="ward"></label><label>Data source<input name="data_source" placeholder="e.g. INEC list, field visit"></label></div>
    <label>Address<input name="address"></label>
    <div class="row2"><label>Latitude<input name="latitude" type="number" step="any"></label><label>Longitude<input name="longitude" type="number" step="any"></label></div>
    <button class="btn btn-primary" type="submit">Save</button></form>`);
  $('#puForm').onsubmit = async e => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const row = { code: fd.code.trim(), name: fd.name.trim(), state: fd.state.trim(), lga: fd.lga.trim(), ward: fd.ward.trim() || null, address: fd.address.trim() || null, data_source: fd.data_source.trim() || null, latitude: fd.latitude === '' ? null : parseFloat(fd.latitude), longitude: fd.longitude === '' ? null : parseFloat(fd.longitude) };
    const { error } = await sb.from('polling_units').insert(row);
    if (error) return toast(error.code === '23505' ? 'That polling-unit code already exists' : error.message, true);
    OPTS = null; closeModal(); toast('Polling unit added'); await loadUnits();
  };
}

async function pageUnit(id) {
  const { data: u } = await must(sb.from('polling_units').select('*').eq('id', id).maybeSingle());
  let lastSig = null;
  livePoll(async alive => {
    if (!u) return;
    const [as, rp] = await Promise.all([
      must(sb.from('accessibility_assessments').select('id,status').eq('polling_unit_id', id)),
      must(sb.from('barrier_reports').select('id,status').eq('polling_unit_id', id))
    ]);
    const ids = as.data.map(a => a.id);
    const ob = ids.length ? await must(sb.from('accessibility_observations').select('id,verification_status').in('assessment_id', ids)) : { data: [] };
    const sig = JSON.stringify([as.data, rp.data, ob.data]);
    if (lastSig === null) { lastSig = sig; return; }
    if (sig === lastSig) return;
    const ae = document.activeElement;
    if (ae && ae !== document.body && ['SELECT', 'INPUT', 'TEXTAREA'].includes(ae.tagName) && $('#view').contains(ae)) return;
    lastSig = sig;
    if (alive()) await renderUnit();
  });
  return renderUnit();
  async function renderUnit() {
  if (!u) { view('<div class="card">Polling unit not found. <a href="#/units">Back</a></div>'); return; }
  const [as, reports] = await Promise.all([
    must(sb.from('accessibility_assessments').select('*').eq('polling_unit_id', id).order('created_at', { ascending: false })),
    must(sb.from('barrier_reports').select('id,reference_code,barrier_type,status,created_at').eq('polling_unit_id', id).order('created_at', { ascending: false }).limit(100))
  ]);
  const cur = as.data[0];
  const obs = cur ? (await must(sb.from('accessibility_observations').select('*').eq('assessment_id', cur.id).order('created_at', { ascending: false }))).data : [];
  const known = FEATURES.map(x => x.toLowerCase());
  const extra = [...new Set(obs.map(o => o.feature).filter(x => !known.includes(String(x).toLowerCase())))];
  const featureRows = [...FEATURES, ...extra].map(ft => {
    const list = obs.filter(o => String(o.feature).toLowerCase() === ft.toLowerCase());
    if (!list.length) return `<tr><td><b>${esc(ft)}</b></td><td class="muted">No information</td><td>${bObs('unassessed')}</td><td></td><td><button class="btn btn-sm btn-icon" data-add="${esc(ft)}" aria-label="Add observation" title="Add observation">${icon('plus')}</button></td></tr>`;
    const live = list.filter(o => o.verification_status !== 'rejected');
    const conflict = new Set(live.map(o => String(o.finding).trim().toLowerCase())).size > 1;
    return list.map((o, i) => `<tr>
      <td>${i === 0 ? `<b>${esc(ft)}</b>${conflict ? '<br><span class="badge b-orange">Conflicting information</span>' : ''}` : ''}</td>
      <td>${esc(o.finding)}${o.notes ? `<br><span class="muted small">${esc(o.notes)}</span>` : ''}<br><span class="muted small">${fmtD(o.created_at)}${o.reviewed_by ? ' · reviewed by ' + esc(pname(o.reviewed_by)) : ''}</span></td>
      <td><select data-obs="${o.id}" style="min-width:140px">${opts(pairs(OBS_STATUS), o.verification_status)}</select></td>
      <td></td><td>${i === 0 ? `<button class="btn btn-sm btn-icon" data-add="${esc(ft)}" aria-label="Add observation" title="Add observation">${icon('plus')}</button>` : ''}</td></tr>`).join('');
  }).join('');

  view(`
  ${backLink('#/units', 'Back to polling units')}
  <div class="page-head"><div><h1>${esc(u.name)}</h1><div class="muted"><span class="mono">${esc(u.code)}</span> ${copyBtn(u.code, 'code')} · ${esc([u.ward, u.lga, u.state].filter(Boolean).join(', '))}${u.is_demo ? ' · <span class="badge b-amber">Demo data</span>' : ''}</div></div>
    ${cur ? `<div class="head-line">${bAssess(cur.status)}</div>` : ''}</div>
  <div class="grid split">
    <div class="card"><h2>Accessibility profile</h2>
      ${cur ? '' : '<div class="note warn" style="margin-bottom:10px">No assessment has been started for this polling unit.</div>'}
      ${cur ? `<div class="head-line" style="margin-bottom:10px"><label style="flex-direction:row;align-items:center;gap:8px">Assessment status <select id="asStatus" style="width:auto">${opts(pairs(ASSESS_STATUS), cur.status)}</select></label><button class="btn btn-sm" id="addObs">Add observation</button></div>
      <div class="table-wrap"><table style="min-width:560px"><thead><tr><th>Feature</th><th>Finding</th><th>Status</th><th></th><th></th></tr></thead><tbody>${featureRows}</tbody></table></div>
      <div class="muted small" style="margin-top:8px">Changing a status to “Human-reviewed” or “Rejected” records you as the reviewer. Changes are written to the audit log.</div>`
        : '<button class="btn btn-primary" id="startAs">Start assessment</button>'}
    </div>
    <div class="grid">
      <div class="card"><h2>Details</h2><dl class="kv"><dt>Address</dt><dd>${esc(u.address || '—')}</dd><dt>Coordinates</dt><dd>${u.latitude != null && u.longitude != null ? esc(u.latitude + ', ' + u.longitude) : '—'}</dd><dt>Data source</dt><dd>${esc(u.data_source || '—')}</dd></dl></div>
      <div class="card"><h2>Reports at this unit</h2><div class="list" id="ureports">${reports.data.length ? '' : '<div class="empty">No reports yet</div>'}</div></div>
      ${as.data.length > 1 ? `<div class="card"><h2>Previous assessments</h2><div class="list">${as.data.slice(1).map(a => `<div class="row"><span>${fmtD(a.assessed_at || a.created_at)}<br><span class="muted small">${esc(pname(a.assessor_id))}</span></span>${bAssess(a.status)}</div>`).join('')}</div></div>` : ''}
    </div>
  </div>`);

  pagedList('#ureports', reports.data, r => `<a class="row" href="#/reports/${r.id}"><span><b class="mono">${esc(r.reference_code)}</b><br><span class="muted small">${esc(pretty(r.barrier_type))} · ${fmtD(r.created_at)}</span></span>${bStatus(r.status)}</a>`, 5);

  const start = $('#startAs');
  if (start) start.onclick = async () => {
    const { error } = await sb.from('accessibility_assessments').insert({ polling_unit_id: id, status: 'in_progress', assessor_id: me.id });
    if (error) return toast(error.message, true);
    toast('Assessment started'); await renderUnit();
  };
  const st = $('#asStatus');
  if (st) st.onchange = async e => {
    const v = e.target.value;
    const patch = { status: v };
    if (['assessed', 'verified'].includes(v)) { patch.assessed_at = new Date().toISOString(); patch.assessor_id = me.id; }
    const { error } = await sb.from('accessibility_assessments').update(patch).eq('id', cur.id);
    if (error) return toast(error.message, true);
    toast('Assessment status updated'); await renderUnit();
  };
  document.querySelectorAll('[data-obs]').forEach(sel => sel.onchange = async e => {
    const v = e.target.value;
    const reviewed = ['verified', 'rejected'].includes(v);
    const { error } = await sb.from('accessibility_observations').update({ verification_status: v, reviewed_by: reviewed ? me.id : null, reviewed_at: reviewed ? new Date().toISOString() : null }).eq('id', sel.dataset.obs);
    if (error) return toast(error.message, true);
    toast('Observation updated'); await renderUnit();
  });
  const openObs = pre => {
    openModal('Add observation', `<form id="obsForm" class="form">
      <label>Feature<select name="feature">${opts(FEATURES.map(x => [x, x]).concat([['__other', 'Other…']]), pre)}</select></label>
      <label id="otherWrap" class="hidden">Feature name<input name="other"></label>
      <label>Finding<input name="finding" required placeholder="e.g. Three steps, no handrail"></label>
      <label>Status<select name="status">${opts([['reported', 'Reported'], ['verified', 'Human-reviewed'], ['ai_flagged', 'AI flagged']], 'reported')}</select></label>
      <label>Notes<textarea name="notes"></textarea></label>
      <button class="btn btn-primary" type="submit">Save observation</button></form>`);
    const form = $('#obsForm');
    form.feature.onchange = () => $('#otherWrap').classList.toggle('hidden', form.feature.value !== '__other');
    form.onsubmit = async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form));
      const feature = fd.feature === '__other' ? (fd.other || '').trim() : fd.feature;
      if (!feature) return toast('Enter a feature name', true);
      const reviewed = fd.status === 'verified';
      const { error } = await sb.from('accessibility_observations').insert({ assessment_id: cur.id, feature, finding: fd.finding.trim(), verification_status: fd.status, notes: fd.notes.trim() || null, reviewed_by: reviewed ? me.id : null, reviewed_at: reviewed ? new Date().toISOString() : null });
      if (error) return toast(error.message, true);
      closeModal(); toast('Observation added'); await renderUnit();
    };
  };
  const ao = $('#addObs'); if (ao) ao.onclick = () => openObs(FEATURES[0]);
  document.querySelectorAll('[data-add]').forEach(b => b.onclick = () => openObs(FEATURES.includes(b.dataset.add) ? b.dataset.add : '__other'));
}
}
