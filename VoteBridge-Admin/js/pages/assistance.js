'use strict';
/* VoteBridge Admin — Assistance requests page */

async function pageAssistance() {
  const f = F.assist;
  view(`<div class="page-head"><h1>Assistance Requests</h1>${exportBtn('expAssist')}</div>
  <div class="note warn" style="margin-bottom:14px">VoteBridge can coordinate and share information. Do not promise physical assistance that cannot be delivered.</div>
  <div class="card filters">
    <label>Search<input id="aq" value="${esc(f.q)}" placeholder="Type or description"></label>
    <label>Status<select id="astat">${opts(pairs(ASSIST_STATUS), f.status, 'All')}</select></label>
  </div>
  <div class="card" id="asl"><div class="empty">Loading…</div></div>`);
  $('#aq').addEventListener('input', debounce(e => { f.q = e.target.value; f.page = 0; load(); }, 350));
  $('#astat').onchange = e => { f.status = e.target.value; f.page = 0; load(); };
  $('#expAssist').onclick = () => runExport('assistance-requests',
    ['Request ID', 'Polling unit code', 'Polling unit', 'State', 'LGA', 'Type', 'Source', 'Status', 'Submitted', 'Assigned to', 'Need'],
    () => { let q = sb.from('assistance_requests').select('*,polling_units(code,name,lga,state)'); if (f.status) q = q.eq('status', f.status); const t = cleanQ(f.q); if (t) q = q.or(`details.ilike.%${t}%,details_en.ilike.%${t}%,request_type.ilike.%${t}%`); return q.order('created_at', { ascending: false }); },
    a => [a.id, a.polling_units?.code, a.polling_units?.name, a.polling_units?.state, a.polling_units?.lga, pretty(a.request_type), (CHANNEL[a.channel] || [pretty(a.channel)])[0], (ASSIST_STATUS[a.status] || [pretty(a.status)])[0], iso(a.created_at), a.assigned_to ? pname(a.assigned_to) : '', a.details_en || a.details || '']);
  async function load(soft) {
    const box = $('#asl');
    try {
      let q = sb.from('assistance_requests').select('*,polling_units(code,name,lga,state)', { count: 'exact' });
      if (f.status) q = q.eq('status', f.status);
      const t = cleanQ(f.q);
      if (t) q = q.or(`details.ilike.%${t}%,details_en.ilike.%${t}%,request_type.ilike.%${t}%`);
      q = q.order('created_at', { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
      const { data, count } = await must(q);
      { const sig = JSON.stringify([data, count, f.page]); if (soft && box._sig === sig) return; box._sig = sig; }
      box.innerHTML = `<div class="table-wrap"><table style="min-width:960px"><thead><tr><th>Request</th><th>Contact</th><th>Polling unit</th><th>Type</th><th>Description</th><th>Submitted</th><th>Status</th><th>Assigned</th></tr></thead><tbody>
      ${data.map(a => `<tr class="click" data-open="${a.id}"><td class="mono">${esc(short(a.id))}</td><td class="small">${a.requester_id ? 'Restricted' : 'Anonymous'}</td><td>${esc(a.polling_units?.name || '—')}<br><span class="muted small">${esc(a.polling_units?.code || '')}</span></td><td>${esc(pretty(a.request_type))}</td><td>${esc(trunc(a.details_en || a.details, 90))}</td><td class="small">${fmtDT(a.created_at)}</td><td>${bAssist(a.status)}</td><td>${a.assigned_to ? esc(pname(a.assigned_to)) : '<span class="muted">Unassigned</span>'}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">No assistance requests</td></tr>'}
      </tbody></table></div>${pager(count || 0, f.page)}`;
      bindList(box, p => { f.page = p; load(); });
      box.querySelectorAll('tr[data-open]').forEach(tr => tr.onclick = () => openAssist(data.find(x => x.id === tr.dataset.open)));
    } catch (e) { if (soft) throw e; box.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
  }
  function openAssist(a) {
    openModal('Assistance request ' + short(a.id), `
      <dl class="kv" style="margin-bottom:12px">
        <dt>Polling unit</dt><dd>${esc(a.polling_units ? a.polling_units.name + ' (' + a.polling_units.code + ')' : '—')}</dd>
        <dt>Type</dt><dd>${esc(pretty(a.request_type))}</dd>
        <dt>Source</dt><dd>${a.channel ? bChannel(a.channel) : '—'}</dd>
        <dt>Submitted</dt><dd>${fmtDT(a.created_at)}</dd>
        <dt>Need</dt><dd>${esc(a.details_en || a.details || '—')} ${copyBtn(a.details_en || a.details || '', 'request text')}</dd>
        ${a.original_language && a.details_en && a.details && a.details !== a.details_en ? `<dt>Original (${esc(a.original_language)})</dt><dd>${esc(a.details)}</dd>` : ''}
        <dt>Contact</dt><dd class="muted">Restricted. Not shown in this dashboard.</dd>
      </dl>
      <form id="asForm" class="form">
        <div class="row2"><label>Status<select name="status">${opts(pairs(ASSIST_STATUS), a.status)}</select></label>
        <label>Assigned to<select name="assigned_to">${staffOpts(a.assigned_to, 'Unassigned')}</select></label></div>
        <label>Follow-up notes<textarea name="follow_up_notes">${esc(a.follow_up_notes || '')}</textarea></label>
        <button class="btn btn-primary" type="submit">Save</button></form>`);
    $('#asForm').onsubmit = async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      const { error } = await sb.from('assistance_requests').update({ status: fd.status, assigned_to: fd.assigned_to || null, follow_up_notes: fd.follow_up_notes.trim() || null }).eq('id', a.id);
      if (error) return toast(error.message, true);
      closeModal(); toast('Request updated'); load();
    };
  }
  await load();
  livePoll(() => load(true));
}

