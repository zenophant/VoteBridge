/* VoteBridge Admin — sign in, reset password with an emailed code (OTP), set a new password */
'use strict';

const LOGIN_EMAIL_KEY = 'vb_admin_email';
const LOGIN_VIEWS = { signin: 'loginForm', forgot: 'forgotForm', code: 'codeForm', newpass: 'newPassForm' };
const LOGIN_MSG = { signin: '#loginError', forgot: '#forgotMsg', code: '#codeMsg', newpass: '#newMsg' };
let resendTimer = null;

function authMsg(e) {
  const m = String((e && e.message) || e || ''), c = String((e && (e.code || e.status)) || ''), all = m + ' ' + c;
  if (/invalid login credentials|invalid_credentials/i.test(all)) return 'That email or password is not right. Check both and try again.';
  if (/email not confirmed|email_not_confirmed/i.test(all)) return 'This email has not been confirmed yet. Open the confirmation link that was sent to your inbox.';
  if (/rate limit|too many|over_.*_rate_limit|429/i.test(all)) return 'Too many attempts. Wait a minute, then try again.';
  if (/failed to fetch|network|load failed/i.test(m)) return 'Cannot reach the server. Check your internet connection and try again.';
  if (/otp_expired|token has expired|invalid.*(token|otp)|otp/i.test(all)) return 'That code is not right or has expired. Check it, or ask for a new one.';
  if (/same_password|different from the old/i.test(all)) return 'Choose a password you have not used before.';
  if (/weak|password should be/i.test(all)) return 'That password is too weak. Use at least 8 characters.';
  if (/session|jwt|expired/i.test(all)) return 'This session has expired. Start the reset again.';
  return m || 'Something went wrong. Try again.';
}
function loginMsg(view, text, kind) {
  const el = $(LOGIN_MSG[view] || LOGIN_MSG.signin); if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('err', kind !== 'ok'); el.classList.toggle('ok', kind === 'ok');
  el.classList.toggle('hidden', !text);
}
function loginView(v) {
  v = LOGIN_VIEWS[v] ? v : 'signin';
  Object.entries(LOGIN_VIEWS).forEach(([k, id]) => $('#' + id).classList.toggle('hidden', k !== v));
  Object.keys(LOGIN_MSG).forEach(k => loginMsg(k, ''));
  clearInterval(resendTimer);
  if (v === 'forgot' && !$('#forgotEmail').value) $('#forgotEmail').value = $('#loginEmail').value.trim();
  const first = { signin: $('#loginEmail').value ? '#loginPass' : '#loginEmail', forgot: '#forgotEmail', code: '#otpCode', newpass: '#newPass' }[v];
  setTimeout(() => { const el = $(first); if (el && !el.closest('.hidden')) el.focus(); }, 30);
}

async function sendReset(email) {
  // The email template must contain {{ .Token }} so the message shows the code (see SETUP.md).
  const { error } = await sb.auth.resetPasswordForEmail(email);
  // Unknown emails get the same answer on purpose, so this page does not reveal who has an account.
  if (error && /rate limit|too many|429|failed to fetch|network/i.test((error.message || '') + (error.status || ''))) throw error;
}
function startResendCountdown() {
  const b = $('#resendBtn'); let left = 60;
  clearInterval(resendTimer);
  const paint = () => { b.disabled = left > 0; b.textContent = left > 0 ? 'Send a new code in ' + left + 's' : 'Send a new code'; };
  paint();
  resendTimer = setInterval(() => { left--; paint(); if (left <= 0) clearInterval(resendTimer); }, 1000);
}
function openCodeStep(email) {
  loginView('code');
  $('#codeForm').dataset.email = email;
  $('#otpCode').value = '';
  $('#sentText').textContent = 'If ' + email + ' belongs to a VoteBridge account, we sent a code to it. It can take a minute to arrive.';
  startResendCountdown();
}

function bindLogin() {
  const saved = (() => { try { return localStorage.getItem(LOGIN_EMAIL_KEY) || ''; } catch (e) { return ''; } })();
  if (saved) $('#loginEmail').value = saved;
  $('#forgotBack').innerHTML = icon('back') + '<span>Back to sign in</span>';

  // show / hide password
  document.querySelectorAll('.pw-toggle').forEach(b => b.onclick = () => {
    const inp = $('#' + b.dataset.for), show = inp.type === 'password';
    const ids = b.dataset.for.startsWith('newPass') ? ['newPass', 'newPass2'] : [b.dataset.for];
    ids.forEach(id => { $('#' + id).type = show ? 'text' : 'password'; });
    document.querySelectorAll('.pw-toggle').forEach(t => { if (ids.includes(t.dataset.for)) { t.textContent = show ? 'Hide' : 'Show'; t.setAttribute('aria-pressed', String(show)); } });
  });

  // caps lock
  const caps = e => { if (e.getModifierState) $('#capsWarn').classList.toggle('hidden', !e.getModifierState('CapsLock')); };
  $('#loginPass').addEventListener('keydown', caps); $('#loginPass').addEventListener('keyup', caps);
  $('#loginPass').addEventListener('blur', () => $('#capsWarn').classList.add('hidden'));

  // sign in
  $('#loginForm').onsubmit = async e => {
    e.preventDefault();
    const email = $('#loginEmail').value.trim(), password = $('#loginPass').value;
    loginMsg('signin', '');
    if (!email) { loginMsg('signin', 'Enter your email.'); return $('#loginEmail').focus(); }
    if (!password) { loginMsg('signin', 'Enter your password.'); return $('#loginPass').focus(); }
    try {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) { loginMsg('signin', authMsg(error)); $('#loginPass').focus(); $('#loginPass').select(); return; }
      try { if ($('#loginRemember').checked) localStorage.setItem(LOGIN_EMAIL_KEY, email); else localStorage.removeItem(LOGIN_EMAIL_KEY); } catch (e2) { /* storage blocked */ }
      $('#loginPass').value = '';
      await enter(data.user);
    } catch (err) { loginMsg('signin', authMsg(err)); }
  };
  $('#toForgot').onclick = () => loginView('forgot');
  $('#forgotBack').onclick = () => loginView('signin');

  // step 1: ask for a code
  $('#forgotForm').onsubmit = async e => {
    e.preventDefault();
    const email = $('#forgotEmail').value.trim();
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) { loginMsg('forgot', 'Enter the email address you sign in with.'); return $('#forgotEmail').focus(); }
    loginMsg('forgot', '');
    try { await sendReset(email); } catch (err) { loginMsg('forgot', authMsg(err)); return; }
    openCodeStep(email);
  };
  // step 2: check the code
  $('#otpCode').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, ''); });
  $('#codeForm').onsubmit = async e => {
    e.preventDefault();
    const token = $('#otpCode').value.replace(/\D/g, '');
    if (token.length < 6) { loginMsg('code', 'Enter the code from the email. It is numbers only.'); return $('#otpCode').focus(); }
    loginMsg('code', '');
    try {
      const { error } = await sb.auth.verifyOtp({ email: $('#codeForm').dataset.email, token, type: 'recovery' });
      if (error) { loginMsg('code', authMsg(error)); $('#otpCode').focus(); $('#otpCode').select(); return; }
      loginView('newpass');
    } catch (err) { loginMsg('code', authMsg(err)); }
  };
  $('#resendBtn').onclick = async () => {
    const b = $('#resendBtn'); b.disabled = true;
    try { await sendReset($('#codeForm').dataset.email); toast('New code sent'); startResendCountdown(); }
    catch (err) { loginMsg('code', authMsg(err)); b.disabled = false; }
  };
  $('#changeEmail').onclick = () => { $('#forgotEmail').value = ''; loginView('forgot'); };

  // step 3: new password
  const mism = () => { const a = $('#newPass').value, b = $('#newPass2').value; $('#newMismatch').classList.toggle('hidden', !b || a === b); };
  $('#newPass').addEventListener('input', mism); $('#newPass2').addEventListener('input', mism);
  $('#newPassForm').onsubmit = async e => {
    e.preventDefault();
    const a = $('#newPass').value, b = $('#newPass2').value;
    if (a.length < 8) { loginMsg('newpass', 'Use at least 8 characters.'); return $('#newPass').focus(); }
    if (a !== b) { loginMsg('newpass', 'The two passwords do not match.'); return $('#newPass2').focus(); }
    loginMsg('newpass', '');
    try {
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) { loginMsg('newpass', authMsg(error)); return; }
      $('#newPass').value = ''; $('#newPass2').value = '';
      toast('Password updated');
      const { data: { user } } = await sb.auth.getUser();
      if (user) await enter(user); else loginView('signin');
    } catch (err) { loginMsg('newpass', authMsg(err)); }
  };
}
