'use strict';
/* VoteBridge Admin — Accessibility assessments page */

async function pageAssessments() {
  const f = F.assess;
  view(`<div class="page-head"><h1>Accessibility Assessments</h1></div>
  <div class="card filters"><label>Status<select id="astatus">${opts(pairs(ASSESS_STATUS), f.status, 'All')}</select></label></div>
  <div class="card" id="alist"><div class="empty">Loading…</div></div>`);
  $('#astatus').onchange = e => { f.status = e.target.value; f.page = 0; load(); };
  async function load(soft) {
    const box = $('#alist');
    try {
      let q = sb.from('accessibility_assessments').select('id,status,assessor_id,assessed_at,created_at,polling_unit_id,polling_units(code,name,state,lga),accessibility_observations(count)', { count: 'exact' });
      if (f.status) q = q.eq('status', f.status);
      q = q.order('created_at', { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
      const { data, count } = await must(q);
      { const sig = JSON.stringify([data, count, f.page]); if (soft && box._sig === sig) return; box._sig = sig; }
      box.innerHTML = `<div class="table-wrap"><table style="min-width:760px"><thead><tr><th>Polling unit</th><th>Location</th><th>Status</th><th>Observations</th><th>Assessor</th><th>Assessed</th></tr></thead><tbody>
      ${data.map(a => `<tr class="click" data-href="#/units/${a.polling_unit_id}"><td><b>${esc(a.polling_units?.name || '—')}</b><br><span class="mono muted">${esc(a.polling_units?.code || '')}</span></td><td>${esc(a.polling_units ? a.polling_units.lga + ', ' + a.polling_units.state : '—')}</td><td>${bAssess(a.status)}</td><td>${a.accessibility_observations?.[0]?.count || 0}</td><td>${esc(pname(a.assessor_id))}</td><td>${fmtD(a.assessed_at)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No assessments yet. Open a polling unit to start one.</td></tr>'}
      </tbody></table></div>${pager(count || 0, f.page)}`;
      bindList(box, p => { f.page = p; load(); });
    } catch (e) { if (soft) throw e; box.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
  }
  await load();
  livePoll(() => load(true));
}

