'use strict';
/* VoteBridge Admin — AI assistant (floating button + modal). Admin only. Read-only answers. */

const AI = { history: [], busy: false, error: null };
const AI_CHIPS = ['What needs review now?', 'Any urgent reports?', 'Which cases are open?', 'Summarise where we are'];

function aiFormat(text) {
  let h = esc(text);
  h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  h = h.replace(/\[([^\]]+)\]\((#\/[a-z0-9\/\-_]+)\)/gi, '<a href="$2" class="ai-link">$1</a>');
  h = h.replace(/^- (.+)$/gm, '• $1');
  return h.replace(/\n/g, '<br>');
}

const AI_ICON = {
  spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6M9 6V4h6v2"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  retry: '<polyline points="23 4 23 10 17 10"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10"/>'
};
const aiIc = (n, px = 18) => `<svg viewBox="0 0 24 24" class="ic" style="width:${px}px;height:${px}px" aria-hidden="true">${AI_ICON[n]}</svg>`;

function mountAssistant() {
  if (!me || me.role !== 'admin' || $('#aiFab')) return;
  const fab = document.createElement('button');
  fab.id = 'aiFab'; fab.type = 'button'; fab.className = 'ai-fab'; fab.setAttribute('aria-label', 'Ask VoteBridge AI');
  fab.innerHTML = aiIc('spark', 24);
  const modal = document.createElement('div');
  modal.id = 'aiModal'; modal.className = 'ai-modal hidden';
  modal.innerHTML = `<div class="ai-box" role="dialog" aria-modal="true" aria-label="Ask VoteBridge AI">
    <div class="ai-head">
      <span class="ai-badge">${aiIc('spark', 22)}</span>
      <div class="ai-title"><b>Ask VoteBridge</b><div class="sub">AI can be wrong. A human makes every review decision.</div>
        <div class="ai-pills"><span class="ai-pill">${aiIc('lock', 11)} Read-only</span><span class="ai-pill">Admin only</span></div></div>
      <button class="ai-hbtn hidden" id="aiClear" type="button" aria-label="Clear conversation" title="Clear conversation" data-nobusy>${aiIc('trash', 16)}</button>
      <button class="ai-hbtn" id="aiClose" type="button" aria-label="Close" title="Close" data-nobusy>${aiIc('x', 18)}</button>
    </div>
    ${window.VB_DEMO ? '<div class="note warn" style="margin:8px 14px 0">Demo assistant: scripted answers over the sample data, not a real AI.</div>' : ''}
    <div class="ai-thread" id="aiThread"></div>
    <form class="ai-form" id="aiForm"><textarea id="aiInput" rows="1" maxlength="2000" placeholder="Ask about reports, cases, polling units…" autocomplete="off"></textarea><button class="btn btn-primary btn-icon" id="aiSend" type="submit" aria-label="Ask" title="Ask">${icon('send')}</button></form>
  </div>`;
  document.body.append(fab, modal);
  const open = () => { modal.classList.remove('hidden'); renderThread(); $('#aiInput').focus(); };
  const close = () => modal.classList.add('hidden');
  fab.onclick = () => { if (fab._moved) return; open(); };
  makeDraggable(fab);
  $('#aiClose').onclick = close;
  $('#aiClear').onclick = () => { if (AI.busy) return; AI.history = []; AI.error = null; renderThread(); $('#aiInput').focus(); };
  modal.onclick = e => { if (e.target === modal) close(); };
  modal.addEventListener('click', e => { if (e.target.closest('.ai-link')) close(); });
  document.addEventListener('keydown', aiEsc);
  bindComposerKeys($('#aiInput'), () => $('#aiForm').requestSubmit());
  $('#aiForm').onsubmit = e => { e.preventDefault(); const v = $('#aiInput').value.trim(); if (v) ask(v); };
}
function aiEsc(e) { if (e.key === 'Escape') { const m = $('#aiModal'); if (m) m.classList.add('hidden'); } }
function unmountAssistant() {
  const f = $('#aiFab'); if (f && f._off) f._off();
  ['aiFab', 'aiModal'].forEach(id => { const el = $('#' + id); if (el) el.remove(); });
  document.removeEventListener('keydown', aiEsc);
  AI.history = []; AI.error = null;
}

/* turn a raw failure into something an admin can act on */
function aiExplain(msg) {
  if (/not deployed|reach the edge function/i.test(msg)) return { title: 'The assistant is not switched on yet', text: 'The admin-assistant function is not deployed on your Supabase project. Deploy it once, then try again.', cmd: 'supabase functions deploy admin-assistant' };
  if (/OPENROUTER_API_KEY/i.test(msg)) return { title: 'The AI key is missing', text: 'The function is deployed but has no OpenRouter key. Set it, then try again.', cmd: 'supabase secrets set OPENROUTER_API_KEY=your-key' };
  if (/administrators only|Not signed in/i.test(msg)) return { title: 'Not allowed', text: msg };
  return { title: 'Could not get an answer', text: msg };
}

function renderChips() {
  const el = $('#aiChips'); if (!el) return;
  el.innerHTML = AI_CHIPS.map(c => `<button type="button" class="chip">${esc(c)}</button>`).join('');
  el.querySelectorAll('.chip').forEach(b => b.onclick = () => ask(b.textContent));
}
function renderThread() {
  const el = $('#aiThread'); if (!el) return;
  const clear = $('#aiClear'); if (clear) clear.classList.toggle('hidden', !AI.history.length);
  if (!AI.history.length) {
    el.innerHTML = `<div class="ai-empty"><span class="ai-badge">${aiIc('spark', 26)}</span><h3>What do you want to check?</h3>
      <p>Ask about reports, cases, assistance requests, polling units or WhatsApp errors. I will pull it up with links.</p><div class="chips" id="aiChips"></div></div>`;
    renderChips();
  } else {
    el.innerHTML = AI.history.map(m => `<div class="ai-msg ${m.role}">${m.role === 'user' ? esc(m.content) : aiFormat(m.content) + `<div class="ai-copy">${copyBtn(m.content, 'answer')}</div>`}</div>`).join('');
  }
  if (AI.busy) el.insertAdjacentHTML('beforeend', '<div class="ai-msg assistant ai-typing" aria-label="Thinking"><span></span><span></span><span></span></div>');
  if (AI.error && !AI.busy) {
    const x = AI.error;
    el.insertAdjacentHTML('beforeend', `<div class="ai-err" role="alert"><b>${aiIc('alert', 16)} ${esc(x.title)}</b><div style="margin-top:4px">${esc(x.text)}</div>
      ${x.cmd ? `<div class="ai-cmd"><span>${esc(x.cmd)}</span>${copyBtn(x.cmd, 'command')}</div>` : ''}
      <button class="btn btn-sm" id="aiRetry" type="button" style="margin-top:10px" data-nobusy>${aiIc('retry', 14)}<span>Try again</span></button></div>`);
    $('#aiRetry').onclick = () => send();
  }
  el.scrollTop = el.scrollHeight;
}
function ask(text) {
  if (AI.busy) return;
  AI.history.push({ role: 'user', content: text });
  $('#aiInput').value = ''; autoGrow($('#aiInput'));
  return send();
}
async function send() {
  if (AI.busy || !AI.history.length) return;
  AI.busy = true; AI.error = null; renderThread();
  try {
    const { data, error } = await sb.functions.invoke('admin-assistant', { body: { messages: AI.history.slice(-12), page: location.hash } });
    if (error) throw new Error(await fnError(error));
    if (data && data.error) throw new Error(data.error);
    AI.history.push({ role: 'assistant', content: (data && data.reply) || 'I did not get an answer. Try asking differently.' });
  } catch (e) {
    AI.error = aiExplain(e.message || String(e));
  }
  AI.busy = false; renderThread();
}

/* Drag the button to any edge of the screen. Tap still opens the assistant. Position is remembered. */
function makeDraggable(fab) {
  const KEY = 'vb-fab', M = 12;
  const size = () => fab.offsetWidth || 54;
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { pos = null; }
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const apply = (fx, fy) => {
    const w = innerWidth, h = innerHeight, z = size();
    fab.classList.add('placed');
    fab.style.left = clamp(fx * w, M, w - z - M) + 'px';
    fab.style.top = clamp(fy * h, M, h - z - M) + 'px';
  };
  if (pos && typeof pos.x === 'number') apply(pos.x, pos.y);
  const onResize = () => { if (pos) apply(pos.x, pos.y); };
  addEventListener('resize', onResize);
  fab._off = () => removeEventListener('resize', onResize);

  let start = null;
  fab.addEventListener('pointerdown', e => {
    const r = fab.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, l: r.left, t: r.top, drag: false };
    fab.setPointerCapture(e.pointerId);
  });
  fab.addEventListener('pointermove', e => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!start.drag && Math.hypot(dx, dy) < 6) return;
    if (!start.drag) { start.drag = true; fab.classList.add('drag', 'placed'); }
    const z = size();
    fab.style.left = clamp(start.l + dx, M, innerWidth - z - M) + 'px';
    fab.style.top = clamp(start.t + dy, M, innerHeight - z - M) + 'px';
  });
  const end = () => {
    if (!start) return;
    const was = start.drag; start = null;
    fab.classList.remove('drag');
    if (!was) return;
    fab._moved = true; setTimeout(() => { fab._moved = false; }, 350);
    // snap to the nearest side
    const r = fab.getBoundingClientRect(), z = size(), w = innerWidth, h = innerHeight;
    const d = { left: r.left, right: w - r.right, top: r.top, bottom: h - r.bottom };
    const side = Object.keys(d).sort((a, b) => d[a] - d[b])[0];
    let x = r.left, y = r.top;
    if (side === 'left') x = M; if (side === 'right') x = w - z - M; if (side === 'top') y = M; if (side === 'bottom') y = h - z - M;
    pos = { x: x / w, y: y / h };
    apply(pos.x, pos.y);
    try { localStorage.setItem(KEY, JSON.stringify(pos)); } catch (e) { /* ignore */ }
  };
  fab.addEventListener('pointerup', end);
  fab.addEventListener('pointercancel', end);
}
