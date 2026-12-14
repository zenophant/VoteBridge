'use strict';
/* VoteBridge Admin — Case management pages */

async function pageCases() {
  const f = F.cases;
  view(`<div class="page-head"><h1>Case Management</h1>${exportBtn('expCases')}</div>
  <div class="card filters"><label>Status<select id="cstat">${opts(pairs(CASE_STATUS), f.status, 'All')}</select></label></div>
  <div class="card" id="cl"><div class="empty">Loading…</div></div>`);
  $('#cstat').onchange = e => { f.status = e.target.value; f.page = 0; load(); };
  async function load(soft) {
    const box = $('#cl');
    try {
      let q = sb.from('barrier_cases').select('*,barrier_reports(reference_code,barrier_type,polling_units(name,code))', { count: 'exact' });
      if (f.status) q = q.eq('status', f.status);
      q = q.order('opened_at', { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
      const { data, count } = await must(q);
      { const sig = JSON.stringify([data, count, f.page]); if (soft && box._sig === sig) return; box._sig = sig; }
      box.innerHTML = `<div class="table-wrap"><table style="min-width:820px"><thead><tr><th>Case</th><th>Report</th><th>Barrier</th><th>Polling unit</th><th>Owner</th><th>Status</th><th>Opened</th></tr></thead><tbody>
      ${data.map(c => `<tr class="click" data-href="#/cases/${c.id}"><td class="mono"><b>${esc(c.case_reference)}</b></td><td class="mono">${esc(c.barrier_reports?.reference_code || '—')}</td><td>${esc(pretty(c.barrier_reports?.barrier_type))}</td><td>${esc(c.barrier_reports?.polling_units?.name || '—')}</td><td>${esc(pname(c.owner_id))}</td><td>${bCase(c.status)}</td><td class="small">${fmtD(c.opened_at)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No cases yet. Confirm a report, then create a case from it.</td></tr>'}
      </tbody></table></div>${pager(count || 0, f.page)}`;
      bindList(box, p => { f.page = p; load(); });
    } catch (e) { if (soft) throw e; box.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
  }
  $('#expCases').onclick = () => runExport('cases',
    ['Case', 'Report', 'Barrier', 'Polling unit code', 'Polling unit', 'State', 'LGA', 'Owner', 'Status', 'Opened', 'Resolved', 'Corrective action', 'Resolution'],
    () => { let q = sb.from('barrier_cases').select('*,barrier_reports(reference_code,barrier_type,polling_units(name,code,state,lga))'); if (f.status) q = q.eq('status', f.status); return q.order('opened_at', { ascending: false }); },
    c => [c.case_reference, c.barrier_reports?.reference_code, pretty(c.barrier_reports?.barrier_type), c.barrier_reports?.polling_units?.code, c.barrier_reports?.polling_units?.name, c.barrier_reports?.polling_units?.state, c.barrier_reports?.polling_units?.lga, c.owner_id ? pname(c.owner_id) : '', (CASE_STATUS[c.status] || [pretty(c.status)])[0], iso(c.opened_at), iso(c.resolved_at), c.corrective_action || '', c.resolution || '']);
  await load();
  livePoll(() => load(true));
}

const EVENT_LABEL = { created: 'Case created', note: 'Internal note', action_taken: 'Action taken', external_referral: 'External referral recorded', followup_evidence_requested: 'Follow-up evidence requested', resolution_verified: 'Resolution verified', assigned: 'Case assigned', status_changed: 'Status changed' };
function eventBody(ev) {
  const d = ev.details || {};
  switch (ev.event_type) {
    case 'status_changed': return `${esc((CASE_STATUS[d.from] || [pretty(d.from)])[0])} to ${esc((CASE_STATUS[d.to] || [pretty(d.to)])[0])}${d.reason ? ' — ' + esc(d.reason) : ''}`;
    case 'created': return d.report_reference ? 'From report ' + esc(d.report_reference) : '';
    case 'assigned': return 'Owner: ' + esc(pname(d.owner_id));
    case 'external_referral': return `<b>${esc(d.organisation)}</b> contacted via ${esc(d.how_contacted)}${d.text ? '<br>' + esc(d.text) : ''}`;
    default: return esc(d.text || '');
  }
}

async function pageCase(id) {
  const caseQ = () => must(sb.from('barrier_cases').select('*,barrier_reports(id,reference_code,barrier_type,status,polling_units(id,name,code,lga,state))').eq('id', id).maybeSingle());
  const evQ = () => must(sb.from('case_events').select('*').eq('case_id', id).order('created_at', { ascending: false }));
  let [{ data: c }, { data: events }] = await Promise.all([caseQ(), evQ()]);
  if (!c) { view('<div class="card">Case not found. <a href="#/cases">Back</a></div>'); return; }

  view(`
  ${backLink('#/cases', 'Back to cases')}
  <div class="page-head" id="chead"></div>
  <div class="grid split">
    <div class="grid">
      <div class="card"><h2>Case details</h2><dl class="kv" id="cdet"></dl></div>
      <div class="card"><h2>Case timeline</h2><div id="tlBox"></div></div>
    </div>
    <div class="grid">
      <div class="card"><h2>Record an update</h2>
        <form id="evForm" class="form">
          <label>Type<select name="type" id="evType">${opts([['note', 'Internal note'], ['action_taken', 'Action taken'], ['external_referral', 'External referral'], ['followup_evidence_requested', 'Follow-up evidence requested'], ['resolution_verified', 'Resolution verified']], 'note')}</select></label>
          <div id="refFields" class="form hidden">
            <div class="note warn">Only record contact that has actually happened. Nothing here is sent to anyone.</div>
            <label>Organisation contacted<input name="organisation"></label>
            <label>How they were contacted<input name="how_contacted" placeholder="Phone call, email, in person, letter…"></label>
          </div>
          <label>Details<textarea name="text" required></textarea></label>
          <button class="btn btn-primary" type="submit">Add to timeline</button>
        </form></div>
      <div class="card"><h2>Change status</h2>
        <form id="stForm" class="form">
          <label>Status<select name="status" id="stSel"></select></label>
          <label id="reasonLbl">Reason<textarea name="reason"></textarea></label>
          <button class="btn" type="submit">Update status</button>
        </form></div>
    </div>
  </div>`);

  function render() {
    const r = c.barrier_reports, pu = r?.polling_units;
    const done = ['resolved', 'closed'].includes(c.status);
    $('#chead').innerHTML = `<div><div class="head-line"><h1 class="mono" style="font-size:22px">${esc(c.case_reference)}</h1>${copyBtn(c.case_reference, 'case reference')}${bCase(c.status)}</div>
      <div class="muted">${esc(pretty(r?.barrier_type))} · ${esc(pu?.name || '—')} · opened ${fmtD(c.opened_at)}</div></div>`;
    $('#cdet').innerHTML = `<dt>Report</dt><dd>${r ? `<a class="mono" href="#/reports/${r.id}">${esc(r.reference_code)}</a>` : '—'}</dd>
      <dt>Polling unit</dt><dd>${pu ? `<a href="#/units/${pu.id}">${esc(pu.name)}</a> · ${esc(pu.lga)}, ${esc(pu.state)}` : '—'}</dd>
      <dt>Corrective action</dt><dd>${esc(c.corrective_action || '—')}${c.corrective_action ? ' ' + copyBtn(c.corrective_action, 'corrective action') : ''}</dd>
      ${c.resolution ? `<dt>Resolution</dt><dd>${esc(c.resolution)}<br><span class="muted small">${fmtDT(c.resolved_at)}</span></dd>` : ''}
      <dt>Case owner</dt><dd><select id="ownerSel" style="max-width:260px">${staffOpts(c.owner_id, 'Unassigned')}</select></dd>`;
    $('#stSel').innerHTML = opts(pairs(CASE_STATUS), c.status);
    $('#reasonLbl').firstChild.textContent = done ? 'Reason' : 'Reason (required to resolve or close)';
    $('#tlBox').innerHTML = events.length ? '<ul class="tl" id="tlist"></ul>' : '<div class="empty">No events yet</div>';
    pagedList('#tlist', events, ev => `<li><div class="t">${esc(EVENT_LABEL[ev.event_type] || pretty(ev.event_type))}</div><div class="m">${esc(pname(ev.actor_id))} · ${fmtDT(ev.created_at)}</div><div>${eventBody(ev)}</div></li>`, 6);
    $('#ownerSel').onchange = async e => {
      const { error } = await sb.rpc('case_assign', { p_case_id: id, p_owner: e.target.value || null });
      if (error) { e.target.value = c.owner_id || ''; return toast(error.message, true); }
      toast('Owner updated'); await refresh();
    };
  }
  async function refresh() {
    const [a, b] = await Promise.all([caseQ(), evQ()]);
    if (a.data) c = a.data; events = b.data;
    render();
  }
  $('#evType').onchange = e => $('#refFields').classList.toggle('hidden', e.target.value !== 'external_referral');
  $('#evForm').onsubmit = async e => {
    e.preventDefault();
    const form = e.target;
    const fd = Object.fromEntries(new FormData(form));
    const details = { text: fd.text.trim() };
    if (fd.type === 'external_referral') { details.organisation = (fd.organisation || '').trim(); details.how_contacted = (fd.how_contacted || '').trim(); }
    const { error } = await sb.rpc('case_add_event', { p_case_id: id, p_event_type: fd.type, p_details: details });
    if (error) return toast(error.message, true);
    form.reset(); $('#refFields').classList.add('hidden');
    toast('Added to timeline'); await refresh();
  };
  $('#stForm').onsubmit = async e => {
    e.preventDefault();
    const form = e.target;
    const fd = Object.fromEntries(new FormData(form));
    if (fd.status === c.status) return toast('Status is unchanged', true);
    const { error } = await sb.rpc('case_set_status', { p_case_id: id, p_status: fd.status, p_reason: fd.reason });
    if (error) return toast(error.message, true);
    form.reason.value = '';
    toast('Status updated'); await refresh();
  };
  render();
  let lastSig = JSON.stringify([c.status, c.owner_id, c.updated_at, events.length]);
  livePoll(async () => {
    const [a, b] = await Promise.all([caseQ(), evQ()]);
    if (!a.data) return;
    const sig = JSON.stringify([a.data.status, a.data.owner_id, a.data.updated_at, b.data.length]);
    if (sig === lastSig) return;
    const typing = (($('#evForm [name=text]') || {}).value) || (($('#stForm [name=reason]') || {}).value) || [$('#ownerSel'), $('#stSel')].includes(document.activeElement);
    if (typing) return;   // try again on the next tick
    lastSig = sig; c = a.data; events = b.data; render();
  });
}
