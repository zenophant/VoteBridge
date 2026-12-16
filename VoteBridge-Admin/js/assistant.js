'use strict';
/* VoteBridge Admin — AI assistant (floating button + modal). Admin only. Read-only answers. */

const AI = { history: [], busy: false };
const AI_CHIPS = ['What needs review now?', 'Any urgent reports?', 'Which cases are open?', 'Summarise where we are'];

function aiFormat(text) {
  let h = esc(text);
  h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  h = h.replace(/\[([^\]]+)\]\((#\/[a-z0-9\/\-_]+)\)/gi, '<a href="$2" class="ai-link">$1</a>');
  h = h.replace(/^- (.+)$/gm, '• $1');
  return h.replace(/\n/g, '<br>');
}

function mountAssistant() {
  if (!me || me.role !== 'admin' || $('#aiFab')) return;
  const fab = document.createElement('button');
  fab.id = 'aiFab'; fab.type = 'button'; fab.className = 'ai-fab'; fab.setAttribute('aria-label', 'Ask VoteBridge AI');
  fab.innerHTML = '<svg viewBox="0 0 24 24" class="ic" style="width:24px;height:24px"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>';
  const modal = document.createElement('div');
  modal.id = 'aiModal'; modal.className = 'ai-modal hidden';
  modal.innerHTML = `<div class="ai-box" role="dialog" aria-modal="true" aria-label="Ask VoteBridge AI">
    <div class="ai-head"><div><b>Ask VoteBridge</b><div class="small muted">Admin only · read-only · AI can be wrong. Humans make review decisions.</div></div><button class="icon-btn" id="aiClose" aria-label="Close">✕</button></div>
    ${window.VB_DEMO ? '<div class="note warn" style="margin:0 14px 8px">Demo assistant: scripted answers over the sample data, not a real AI.</div>' : ''}
    <div class="ai-thread" id="aiThread"></div>
    <div class="chips ai-chips" id="aiChips"></div>
    <form class="ai-form" id="aiForm"><input id="aiInput" placeholder="Ask about reports, cases, polling units…" autocomplete="off"><button class="btn btn-primary" id="aiSend" type="submit">Ask</button></form>
  </div>`;
  document.body.append(fab, modal);
  const open = () => { modal.classList.remove('hidden'); renderThread(); $('#aiInput').focus(); };
  const close = () => modal.classList.add('hidden');
  fab.onclick = () => { if (fab._moved) return; open(); };
  makeDraggable(fab);
  $('#aiClose').onclick = close;
  modal.onclick = e => { if (e.target === modal) close(); };
  modal.addEventListener('click', e => { if (e.target.closest('.ai-link')) close(); });
  document.addEventListener('keydown', aiEsc);
  $('#aiForm').onsubmit = e => { e.preventDefault(); const v = $('#aiInput').value.trim(); if (v) ask(v); };
  renderChips();
}
function aiEsc(e) { if (e.key === 'Escape') { const m = $('#aiModal'); if (m) m.classList.add('hidden'); } }
function unmountAssistant() {
  const f = $('#aiFab'); if (f && f._off) f._off();
  ['aiFab', 'aiModal'].forEach(id => { const el = $('#' + id); if (el) el.remove(); });
  document.removeEventListener('keydown', aiEsc);
  AI.history = [];
}

function renderChips() {
  const el = $('#aiChips'); if (!el) return;
  el.innerHTML = AI.history.length ? '' : AI_CHIPS.map(c => `<button type="button" class="chip">${esc(c)}</button>`).join('');
  el.querySelectorAll('.chip').forEach(b => b.onclick = () => ask(b.textContent));
}
function renderThread() {
  const el = $('#aiThread'); if (!el) return;
  el.innerHTML = AI.history.length ? AI.history.map(m => `<div class="ai-msg ${m.role}">${m.role === 'user' ? esc(m.content) : aiFormat(m.content) + `<div class="ai-copy">${copyBtn(m.content, 'answer')}</div>`}</div>`).join('')
    : '<div class="ai-msg assistant">Hi. Ask me about reports, cases, assistance requests, polling units or WhatsApp errors, and I will pull it up with links.</div>';
  if (AI.busy) el.insertAdjacentHTML('beforeend', '<div class="ai-msg assistant muted">Thinking…</div>');
  el.scrollTop = el.scrollHeight;
}
async function ask(text) {
  if (AI.busy) return;
  AI.history.push({ role: 'user', content: text });
  $('#aiInput').value = ''; AI.busy = true; renderChips(); renderThread();
  let reply;
  try {
    const { data, error } = await sb.functions.invoke('admin-assistant', { body: { messages: AI.history.slice(-12), page: location.hash } });
    if (error) throw new Error(await fnError(error));
    reply = (data && data.reply) || 'I did not get an answer. Try asking differently.';
  } catch (e) {
    reply = 'The assistant could not answer: ' + (e.message || e) + '\n\nIf this is the first time, the assistant service may not be set up yet.';
  }
  AI.history.push({ role: 'assistant', content: reply });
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
