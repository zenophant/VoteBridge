'use strict';
/* VoteBridge Admin — Settings */

async function pageSettings() {
  view(`<div class="page-head"><h1>Settings</h1></div>
  <div class="grid cols-2">
    <div class="card"><h2>Your profile</h2>
      <form id="prof" class="form">
        <label>Display name<input name="name" required maxlength="80" value="${esc(me.full_name || '')}"></label>
        <label>Email<input value="${esc(me.email || '')}" disabled></label>
        <label>Role<input value="${esc(pretty(me.role))}" disabled></label>
        <button class="btn btn-primary" type="submit">Save profile</button>
      </form></div>
    <div class="card"><h2>Change password</h2>
      <form id="pw" class="form" autocomplete="off">
        <label>New password<input type="password" name="p1" minlength="8" required autocomplete="new-password"></label>
        <label>Repeat new password<input type="password" name="p2" minlength="8" required autocomplete="new-password"></label>
        <button class="btn btn-primary" type="submit">Update password</button>
      </form></div>
    <div class="card"><h2>WhatsApp replies</h2>
      <dl class="kv">
        <dt>Signature</dt><dd>Every reply sent from this dashboard ends with: <div class="sig" style="margin-top:6px">${esc(SIGNATURE)}</div></dd>
        <dt>Takeover timeout</dt><dd>The bot takes over again after ${Math.round((CONFIG.TAKEOVER_SECONDS || 60) / 60) === 1 ? '1 minute' : (CONFIG.TAKEOVER_SECONDS || 60) + ' seconds'} without activity from you.</dd>
        <dt>Reply window</dt><dd>You can reply for 24 hours after the user's last message (a WhatsApp rule).</dd></dl></div>
    <div class="card"><h2>About this dashboard</h2>
      <dl class="kv"><dt>Signed in as</dt><dd>${esc(me.full_name || me.email || '')}</dd>
        <dt>Live updates</dt><dd>${$('#rtDot')?.classList.contains('on') ? 'On' : 'Off'}</dd>
        <dt>Privacy</dt><dd>Phone numbers are masked by default. This site asks search engines not to index it.</dd></dl></div>
  </div>`);
  $('#prof').onsubmit = async e => {
    e.preventDefault();
    const name = new FormData(e.target).get('name').trim();
    const { error } = await sb.rpc('update_my_profile', { p_name: name });
    if (error) return toast(error.message, true);
    me.full_name = name; people[me.id] = name;
    const p = peopleList.find(x => x.id === me.id); if (p) p.full_name = name;
    $('#whoTop').innerHTML = `${esc(name)}<br><span class="muted small">${esc(pretty(me.role))}</span>`;
    $('#whoSide').textContent = name + ' · ' + pretty(me.role);
    toast('Profile saved');
  };
  $('#pw').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get('p1') !== fd.get('p2')) return toast('The two passwords do not match', true);
    if (String(fd.get('p1')).length < 8) return toast('Use at least 8 characters', true);
    const { error } = await sb.auth.updateUser({ password: fd.get('p1') });
    if (error) return toast(error.message, true);
    e.target.reset(); toast('Password updated');
  };
}
