'use strict';
/* VoteBridge Admin — Team & Reviewers */

async function pageTeam() {
  const isAdmin = me.role === 'admin';
  view(`<div class="page-head"><h1>Team &amp; Reviewers</h1></div>
  <div class="card" id="tmList"><div class="empty">Loading…</div></div>
  ${isAdmin ? `<div class="card"><h2>Add a reviewer</h2>
    <div class="muted small" style="margin-bottom:8px">Find someone who already has an account and give them reviewer access. They must sign up first.</div>
    <div class="filters" style="margin-bottom:0"><label>Search by name<input id="tmq" placeholder="Type at least 2 letters"></label></div>
    <div id="tmFound" style="margin-top:10px"></div></div>` : '<div class="note">Only administrators can change roles.</div>'}`);

  async function load() {
    const box = $('#tmList');
    try {
      const [staff, reps, cases] = await Promise.all([
        must(sb.from('profiles').select('id,full_name,role').in('role', ['reviewer', 'admin']).order('full_name')),
        must(sb.from('barrier_reports').select('assigned_to').in('status', ['submitted', 'under_review', 'evidence_needed']).not('assigned_to', 'is', null).limit(10000)),
        must(sb.from('barrier_cases').select('owner_id').in('status', ['open', 'in_progress']).not('owner_id', 'is', null).limit(10000))
      ]);
      peopleList = staff.data; people = Object.fromEntries(peopleList.map(p => [p.id, p.full_name || 'Unnamed']));
      const rc = countBy(reps.data, x => x.assigned_to), cc = countBy(cases.data, x => x.owner_id);
      const rows = staff.data.map(p => `<tr>
        <td><b>${esc(p.full_name || 'Unnamed')}</b>${p.id === me.id ? ' <span class="badge b-teal">You</span>' : ''}</td>
        <td>${isAdmin && p.id !== me.id ? `<select data-role="${p.id}" style="min-width:120px">${opts([['reviewer', 'Reviewer'], ['admin', 'Admin']], p.role)}</select>` : `<span class="badge ${p.role === 'admin' ? 'b-purple' : 'b-blue'}">${esc(pretty(p.role))}</span>`}</td>
        <td>${rc[p.id] || 0}</td><td>${cc[p.id] || 0}</td>
        <td>${isAdmin && p.id !== me.id ? `<button class="btn btn-sm btn-danger btn-icon" data-remove="${p.id}" data-name="${esc(p.full_name || 'this person')}" aria-label="Remove access" title="Remove access">${icon('trash')}</button>` : ''}</td></tr>`).join('');
      box.innerHTML = `<div class="table-wrap"><table style="min-width:620px"><thead><tr><th>Name</th><th>Role</th><th>Open reports</th><th>Open cases</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">No staff yet</td></tr>'}</tbody></table></div>
        <div class="muted small" style="margin-top:8px">Reviewers make review decisions. Administrators can also manage the team and use the AI assistant.</div>`;
      box.querySelectorAll('[data-role]').forEach(sel => sel.onchange = async e => {
        const { error } = await sb.rpc('set_staff_role', { p_user: sel.dataset.role, p_role: e.target.value });
        if (error) { toast(error.message, true); return load(); }
        toast('Role updated'); await load();
      });
      box.querySelectorAll('[data-remove]').forEach(b => b.onclick = async () => {
        if (!await confirmBox('Remove access?', `${b.dataset.name} will no longer be able to open this dashboard. Their past work stays in the audit log.`, 'Remove access', true)) return;
        const { error } = await sb.rpc('set_staff_role', { p_user: b.dataset.remove, p_role: 'citizen' });
        if (error) return toast(error.message, true);
        toast('Access removed'); await load();
      });
    } catch (e) { box.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
  }
  if (isAdmin) $('#tmq').addEventListener('input', debounce(async e => {
    const t = cleanQ(e.target.value), out = $('#tmFound');
    if (t.length < 2) { out.innerHTML = ''; return; }
    try {
      const { data } = await must(sb.from('profiles').select('id,full_name,role').ilike('full_name', `%${t}%`).not('role', 'in', '("reviewer","admin")').limit(10));
      out.innerHTML = data.length ? data.map(p => `<div class="row" style="display:flex;justify-content:space-between;align-items:center;padding:6px 0"><span>${esc(p.full_name || 'Unnamed')}</span><button class="btn btn-sm" data-add="${p.id}">Make reviewer</button></div>`).join('') : '<div class="empty">No matching accounts</div>';
      out.querySelectorAll('[data-add]').forEach(b => b.onclick = async () => {
        const { error } = await sb.rpc('set_staff_role', { p_user: b.dataset.add, p_role: 'reviewer' });
        if (error) return toast(error.message, true);
        toast('Reviewer added'); out.innerHTML = ''; $('#tmq').value = ''; await load();
      });
    } catch (err) { out.innerHTML = `<div class="error">${esc(err.message || err)}</div>`; }
  }, 350));
  await load();
}
