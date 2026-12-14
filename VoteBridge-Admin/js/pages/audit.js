'use strict';
/* VoteBridge Admin — Audit log page */

async function pageAudit() {
  const f = F.audit; f.page = f.page || 0;
  const types = ['barrier_reports', 'review_decisions', 'barrier_cases', 'case_events', 'assistance_requests', 'accessibility_assessments', 'accessibility_observations', 'polling_units', 'wa_conversations'];
  view(`<div class="page-head"><h1>Audit Log</h1>${exportBtn('expAudit')}</div>
  <div class="card filters"><label>Record type<select id="atype">${opts(types.map(t => [t, entityLabel(t)]), f.type, 'All')}</select></label></div>
  <div class="card" id="aud"><div class="empty">Loading…</div></div>`);
  $('#atype').onchange = e => { f.type = e.target.value; f.page = 0; load(); };
  const link = a => {
    if (a.entity_type === 'barrier_reports') return `#/reports/${a.entity_id}`;
    if (a.entity_type === 'barrier_cases') return `#/cases/${a.entity_id}`;
    if (a.entity_type === 'polling_units') return `#/units/${a.entity_id}`;
    if (a.entity_type === 'wa_conversations') return `#/whatsapp/${a.entity_id}`;
    return null;
  };
  $('#expAudit').onclick = () => runExport('audit-log',
    ['When', 'Who', 'Action', 'Record type', 'Record ID', 'What changed'],
    () => { let q = sb.from('audit_logs').select('*'); if (f.type) q = q.eq('entity_type', f.type); return q.order('created_at', { ascending: false }); },
    a => [iso(a.created_at), pname(a.actor_id), actionLabel(a.action), entityLabel(a.entity_type), a.entity_id, auditSummary(a).replace(/<\/div>/g, '; ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")]);
  async function load(soft) {
    const box = $('#aud');
    try {
      let q = sb.from('audit_logs').select('*', { count: 'exact' });
      if (f.type) q = q.eq('entity_type', f.type);
      q = q.order('created_at', { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
      const { data, count } = await must(q);
      { const sig = JSON.stringify([data, count, f.page]); if (soft && box._sig === sig) return; box._sig = sig; }
      box.innerHTML = `<div class="table-wrap"><table style="min-width:700px"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>What changed</th></tr></thead><tbody>
      ${data.map(a => { const l = link(a); return `<tr><td class="small">${fmtDT(a.created_at)}</td><td>${esc(pname(a.actor_id))}</td><td>${esc(actionLabel(a.action))}</td><td>${esc(entityLabel(a.entity_type))}${l ? ` · <a class="mono" href="${l}">${esc(short(a.entity_id))}</a>` : ` · <span class="mono">${esc(short(a.entity_id))}</span>`}</td><td class="small">${auditSummary(a)}</td></tr>`; }).join('') || '<tr><td colspan="5" class="empty">No staff actions logged yet</td></tr>'}
      </tbody></table></div>${pager(count || 0, f.page)}`;
      bindList(box, p => { f.page = p; load(); });
    } catch (e) { if (soft) throw e; box.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
  }
  await load();
  livePoll(() => load(true));
}
