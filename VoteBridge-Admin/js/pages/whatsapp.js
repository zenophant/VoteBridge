'use strict';
/* VoteBridge Admin — WhatsApp: inbox, media preview, realtime, reply from dashboard, human takeover */

const maskWa = id => { id = String(id || ''); return id.length > 7 ? id.slice(0, 4) + '••••' + id.slice(-3) : id; };
const JOB_STATUS = { pending: ['Pending', 'gray'], processing: ['Processing', 'amber'], completed: ['Done', 'green'], failed: ['Failed', 'red'] };
const bJob = mk(JOB_STATUS);
const MSG_PAGE = 40;
const MEDIA_CACHE = {};
const MSGS = {};
const TK_SECONDS = CONFIG.TAKEOVER_SECONDS || 60;
const SIGNATURE = 'Sent by VoteBridge review team';
const DELIVERY = { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', pending: 'Sending' };
const tkActive = c => !!(c && c.human_takeover && c.takeover_expires_at && new Date(c.takeover_expires_at) > Date.now());
/* WhatsApp-style *bold*: asterisks must touch the text and sit at a word edge */
const WA_SEARCH = '<svg class="ic" viewBox="0 0 24 24" style="width:16px;height:16px" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
function waFmt(t) { return esc(t).replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])/g, '$1<b>$2</b>'); }
function waClearMarks(root) { root.querySelectorAll('mark.wa-hit').forEach(m => m.replaceWith(document.createTextNode(m.textContent))); root.querySelectorAll('.mtxt').forEach(n => n.normalize()); }
function waMarkText(root, term) {
  const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  root.querySelectorAll('.mtxt').forEach(el => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    nodes.forEach(n => {
      const t = n.nodeValue; re.lastIndex = 0;
      if (!re.test(t)) return;
      re.lastIndex = 0;
      const frag = document.createDocumentFragment(); let last = 0, m;
      while ((m = re.exec(t))) {
        if (m.index > last) frag.append(t.slice(last, m.index));
        const mk = document.createElement('mark'); mk.className = 'wa-hit'; mk.textContent = m[0]; frag.append(mk);
        last = m.index + m[0].length;
      }
      if (last < t.length) frag.append(t.slice(last));
      n.replaceWith(frag);
    });
  });
}
function splitSig(t) { const m = String(t || '').match(/^([\s\S]*?)\n+> Sent by VoteBridge review team\s*$/); return m ? [m[1], true] : [String(t || ''), false]; }

/* ---------- media preview ---------- */
async function mediaUrl(m) {
  if (MEDIA_CACHE[m.media_id]) return MEDIA_CACHE[m.media_id];
  const { data, error } = await sb.functions.invoke('wa-media', { body: { media_id: m.media_id, mime: m.media_mime_type, type: m.message_type } });
  if (error) throw error;
  if (!data) throw new Error('No data');
  const mime = m.media_mime_type || ({ image: 'image/jpeg', sticker: 'image/webp', audio: 'audio/ogg', video: 'video/mp4' }[m.message_type]) || 'application/octet-stream';
  const blob = new Blob([data], { type: mime });
  return (MEDIA_CACHE[m.media_id] = URL.createObjectURL(blob));
}
async function loadMedia(el) {
  const m = MSGS[el.dataset.mid];
  if (!m || !m.media_id) { el.innerHTML = '<span class="muted small">Media not available</span>'; return; }
  try {
    const u = await mediaUrl(m), t = m.message_type;
    if (t === 'image' || t === 'sticker') el.innerHTML = `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Photo from user"></a>`;
    else if (t === 'audio') el.innerHTML = `<audio controls src="${esc(u)}"></audio>`;
    else if (t === 'video') el.innerHTML = `<video controls src="${esc(u)}"></video>`;
    else el.innerHTML = `<a href="${esc(u)}" target="_blank" rel="noopener">Open file</a>`;
  } catch (e) {
    el.innerHTML = '<span class="merr">Could not load this media. It may have expired, or media is not available yet.</span>';
  }
}
const mediaObs = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  entries.forEach(en => { if (en.isIntersecting) { mediaObs.unobserve(en.target); loadMedia(en.target); } });
}, { rootMargin: '300px' }) : null;
function watchMedia(root) {
  root.querySelectorAll('.media:not([data-done])').forEach(el => { el.dataset.done = '1'; if (mediaObs) mediaObs.observe(el); else loadMedia(el); });
}

function msgHtml(m) {
  MSGS[m.id] = m;
  const out = m.direction === 'outgoing';
  const hasMedia = m.message_type && m.message_type !== 'text';
  const by = out ? (m.sent_by ? ' · sent by ' + esc(pname(m.sent_by)) : ' · Bot') : '';
  const [body, signed] = splitSig(m.content);
  return `<div class="msg ${out ? 'out' : 'in'}" data-id="${m.id}">
    ${hasMedia ? `<div class="media" data-mid="${m.id}"><span class="muted small">Loading media…</span></div>` : ''}
    ${body ? `<div class="mtxt">${waFmt(body)}</div>` : (hasMedia ? '' : '<div class="mtxt muted"><i>No text</i></div>')}
    ${signed ? `<div class="sig">${SIGNATURE}</div>` : ''}
    <div class="mm">${fmtDT(m.created_at)}${by}${m.delivery_status ? ' · ' + esc(DELIVERY[m.delivery_status] || pretty(m.delivery_status)) : ''}${body ? ' ' + copyBtn(body, 'message') : ''}</div>
    ${m.error_message ? `<div class="merr">${esc(m.error_message)}</div>` : ''}</div>`;
}

async function pageWhatsapp(selId) {
  const f = F.wa; f.page = f.page || 0;
  const [errMsgs, failedJobs] = await Promise.all([
    must(sb.from('wa_messages').select('conversation_id').not('error_message', 'is', null).limit(500)),
    must(sb.from('wa_jobs').select('id', { count: 'exact', head: true }).eq('status', 'failed'))
  ]);
  const errConv = new Set(errMsgs.data.map(m => m.conversation_id));
  let conv = null, msgs = [], hasMore = false, jobsLoaded = false, findTerm = '', findIdx = -1;

  view(`
  <div class="page-head"><h1>WhatsApp</h1><span class="muted small" id="waStats"></span></div>
  <div class="wa ${selId ? 'has-sel' : ''}">
    <div class="wa-list card">
      <input id="waq" type="search" value="${esc(f.q)}" placeholder="Search a number">
      <div class="chips" id="waChips"></div>
      <div id="waItems"><div class="empty">Loading…</div></div>
      <div id="waPager"></div>
    </div>
    <div class="wa-chat card" id="waChat">${selId ? '<div class="empty">Loading…</div>' : '<div class="empty">Select a conversation</div>'}</div>
  </div>`);

  /* ----- conversation list ----- */
  const chip = (k, l) => `<button class="chip ${f.filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`;
  function renderChips() {
    $('#waChips').innerHTML = chip('all', 'All') + chip('errors', 'Errors') + chip('takeover', 'Human');
    document.querySelectorAll('#waChips .chip').forEach(b => b.onclick = () => { f.filter = b.dataset.f; f.page = 0; renderChips(); loadList(); });
  }
  async function loadList() {
    try {
      let q = sb.from('wa_conversations').select('*', { count: 'exact' });
      if (f.filter === 'takeover') q = q.eq('human_takeover', true).gt('takeover_expires_at', new Date().toISOString());
      if (f.filter === 'errors') q = q.in('id', [...errConv]);
      const t = cleanQ(f.q);
      if (t) q = q.or(`wa_id.ilike.%${t}%`);
      q = q.order('last_message_at', { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
      const { data, count } = await must(q);
      $('#waStats').textContent = `${errConv.size} with errors · ${failedJobs.count || 0} failed job${failedJobs.count === 1 ? '' : 's'}`;
      $('#waItems').innerHTML = data.length ? data.map(c => `
        <a class="wa-item ${c.id === selId ? 'sel' : ''}" href="#/whatsapp/${c.id}">
          <div class="wa-top"><b class="mono">${esc(maskWa(c.wa_id))}</b><span class="muted small">${fmtD(c.last_message_at)}</span></div>
          <div class="small muted">${esc(pretty(c.current_state))}</div>
          <div class="head-line" style="margin-top:3px">${errConv.has(c.id) ? '<span class="badge b-red">Error</span>' : ''}${tkActive(c) ? '<span class="badge b-purple">Human</span>' : ''}${c.is_blocked ? '<span class="badge b-gray">Blocked</span>' : ''}</div>
        </a>`).join('') : '<div class="empty">No conversations</div>';
      $('#waPager').innerHTML = (count || 0) > PAGE ? pager(count, f.page) : '';
      bindList($('#waPager'), p => { f.page = p; loadList(); });
    } catch (e) { $('#waItems').innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
  }
  const softList = debounce(loadList, 600);
  $('#waq').addEventListener('input', debounce(e => { f.q = e.target.value; f.page = 0; loadList(); }, 350));

  /* ----- chat ----- */
  const lastIncoming = () => { for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].direction === 'incoming') return new Date(msgs[i].created_at); return null; };
  function windowLeftMs() { const t = lastIncoming(); return t ? 24 * 3600e3 - (Date.now() - t) : -1; }

  /* ----- takeover: expires after TK_SECONDS of no activity from the admin ----- */
  let lastTouch = 0;
  function touch(force) {
    if (!conv || !tkActive(conv)) return;
    conv.takeover_expires_at = new Date(Date.now() + TK_SECONDS * 1000).toISOString();
    if (!force && Date.now() - lastTouch < 15000) return;
    lastTouch = Date.now();
    sb.rpc('conversation_takeover_touch', { p_conversation_id: conv.id, p_seconds: TK_SECONDS }).then(() => {}, () => {});
  }
  function botBack(msg) {
    if (!conv) return;
    conv.human_takeover = false;
    sb.rpc('expire_takeovers').then(() => {}, () => {});
    toast(msg || 'No activity for a minute. The bot is back in charge.');
    renderHead(); renderComposer(); softList();
  }
  function tick() {
    if (!conv || !conv.human_takeover) return;
    if (!tkActive(conv)) return botBack();
    const el = $('#tkLeft'); if (!el) return;
    const sec = Math.max(0, Math.ceil((new Date(conv.takeover_expires_at) - Date.now()) / 1000));
    el.textContent = `Bot resumes in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} if idle`;
  }
  const timer = setInterval(tick, 1000);
  onCleanup(() => clearInterval(timer));

  function renderHead() {
    const el = $('#waHead'); if (!el) return;
    const on = tkActive(conv);
    el.innerHTML = `<a href="#/whatsapp" class="wa-back" aria-label="Back to conversations">${icon('back')}</a><b class="mono" id="waNum">${esc(maskWa(conv.wa_id))}</b>
      ${on ? '<span class="badge b-purple">Human in control</span>' : '<span class="badge b-teal">Bot in control</span>'}${conv.is_blocked ? '<span class="badge b-gray">Blocked</span>' : ''}
      ${on ? '<span class="tk-left" id="tkLeft"></span>' : ''}
      <span style="margin-left:auto" class="head-line"><button class="btn btn-sm btn-icon" id="findBtn" type="button" aria-label="Search this conversation" title="Search this conversation" data-nobusy>${WA_SEARCH}</button><button class="btn btn-sm btn-icon" id="infoBtn" type="button" aria-label="Conversation info" title="Info" data-nobusy>${icon('info')}</button>
      <button class="btn btn-sm ${on ? '' : 'btn-primary'}" id="tkBtn" type="button">${on ? 'Hand back to bot' : 'Take over'}</button></span>`;
    $('#infoBtn').onclick = toggleInfo;
    $('#findBtn').onclick = () => toggleFind();
    $('#tkBtn').onclick = async () => {
      const turnOn = !tkActive(conv);
      const { error } = await sb.rpc('conversation_set_takeover', { p_conversation_id: conv.id, p_on: turnOn, p_seconds: TK_SECONDS });
      if (error) return toast(error.message, true);
      conv.human_takeover = turnOn;
      conv.takeover_expires_at = turnOn ? new Date(Date.now() + TK_SECONDS * 1000).toISOString() : null;
      lastTouch = Date.now();
      toast(turnOn ? 'You are in control. The bot is paused while you are active.' : 'Handed back to the bot');
      renderHead(); renderComposer(); softList(); tick();
    };
    tick();
  }

  function renderComposer() {
    const el = $('#waComposer'); if (!el) return;
    const left = windowLeftMs();
    if (conv.is_blocked) { el.innerHTML = '<div class="note warn">This number is blocked. Replies are disabled.</div>'; return; }
    if (!tkActive(conv)) { el.innerHTML = '<div class="note">The bot is handling this chat. To reply, press <b>Take over</b>. The bot goes quiet while you are active and takes over again after 1 minute without activity.</div>'; return; }
    if (left <= 0) { el.innerHTML = '<div class="note warn">It has been over 24 hours since the user last wrote. WhatsApp only allows free-form replies within 24 hours of their last message.</div>'; return; }
    const h = Math.floor(left / 3600e3), mi = Math.floor((left % 3600e3) / 60e3);
    const keep = $('#waText') ? $('#waText').value : '';
    el.innerHTML = `<form id="waForm" class="composer"><textarea id="waText" rows="1" maxlength="1000" placeholder="Write a reply…"></textarea><button class="btn btn-primary btn-icon wa-send" id="waSend" type="submit" aria-label="Send reply" title="Send">${icon('send')}</button></form>
      <div class="muted small wa-hint">You can reply for ${h}h ${mi}m. Every reply ends with “${SIGNATURE}”.</div>`;
    const ta = $('#waText'); ta.value = keep;
    ta.oninput = () => touch(false);
    bindComposerKeys(ta, () => $('#waForm').requestSubmit());
    autoGrow(ta);
    $('#waForm').onsubmit = async e => {
      e.preventDefault();
      const text = ta.value.trim(); if (!text) return;
      touch(true);
      const { data, error } = await sb.functions.invoke('send-whatsapp-reply', { body: { conversation_id: conv.id, text } });
      if (error) return toast(await fnError(error), true);
      ta.value = ''; autoGrow(ta);
      touch(true);
      if (data && data.message) appendMsg(data.message);
    };
  }

  function appendMsg(m) {
    if (msgs.some(x => x.id === m.id)) return;
    msgs.push(m);
    const box = $('#waMsgs'); if (!box) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    box.insertAdjacentHTML('beforeend', msgHtml(m));
    watchMedia(box);
    if (near || m.direction === 'outgoing') box.scrollTop = box.scrollHeight;
    renderComposer();
    if (findTerm) refreshFind(true);
  }

  async function toggleInfo() {
    const p = $('#waInfo'); p.classList.toggle('hidden');
    if (p.classList.contains('hidden') || jobsLoaded) return;
    jobsLoaded = true;
    const ids = msgs.map(m => m.id);
    const jobs = ids.length ? (await must(sb.from('wa_jobs').select('*').in('message_id', ids))).data : [];
    const ctx = conv.context && Object.keys(conv.context).length ? Object.entries(conv.context).map(([k, v]) => pretty(k) + ': ' + (typeof v === 'object' ? JSON.stringify(v) : v)).join('\n') : '';
    let shown = false;
    p.innerHTML = `<dl class="kv" style="grid-template-columns:100px 1fr">
        <dt>Number</dt><dd><span class="mono" id="waNum2">${esc(maskWa(conv.wa_id))}</span> <button class="btn btn-sm" id="reveal" type="button" data-nobusy>Show</button> <span id="waCopy" class="hidden">${copyBtn(conv.wa_id, 'number')}</span></dd>
        <dt>Chat step</dt><dd>${esc(pretty(conv.current_state))}</dd><dt>Chat flow</dt><dd>${esc(pretty(conv.active_flow))}</dd>
        <dt>Started</dt><dd>${fmtDT(conv.created_at)}</dd></dl>
      ${ctx ? `<details style="margin-top:8px"><summary class="small" style="cursor:pointer">What the bot knows about this chat</summary><pre class="ctx">${esc(trunc(ctx, 1200))}</pre></details>` : ''}
      <h3 style="margin:12px 0 4px">Workflow activity</h3><div class="list" id="jobList">${jobs.length ? '' : '<div class="empty">No jobs</div>'}</div>`;
    const sorted = [...jobs].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    pagedList('#jobList', sorted, j => `<div class="row"><span>${esc(pretty(j.job_type))}<br><span class="muted small">${fmtDT(j.created_at)} · ${j.attempts}/${j.max_attempts} tries</span>${j.error_message ? `<br><span class="merr">${esc(j.error_message)}</span>` : ''}</span>${bJob(j.status)}</div>`, 4);
    $('#reveal').onclick = e => { shown = !shown; $('#waNum2').textContent = shown ? conv.wa_id : maskWa(conv.wa_id); $('#waNum').textContent = shown ? conv.wa_id : maskWa(conv.wa_id); e.target.textContent = shown ? 'Hide' : 'Show'; $('#waCopy').classList.toggle('hidden', !shown); };
  }

  /* ----- search inside this conversation ----- */
  async function loadAllOlder() {
    const box = $('#waMsgs'); let guard = 0;
    while (hasMore && guard++ < 25) {
      const rr = await must(sb.from('wa_messages').select('*').eq('conversation_id', selId).lt('created_at', msgs[0].created_at).order('created_at', { ascending: false }).limit(MSG_PAGE));
      const batch = rr.data.reverse(), older = $('#older');
      hasMore = rr.data.length === MSG_PAGE;
      if (!batch.length) { hasMore = false; if (older) older.remove(); break; }
      msgs = [...batch, ...msgs];
      const html = batch.map(msgHtml).join('');
      if (older) older.insertAdjacentHTML('afterend', html); else box.insertAdjacentHTML('afterbegin', html);
      if (!hasMore && older) older.remove();
    }
    watchMedia(box);
  }
  function setCur(hits, scroll) {
    hits.forEach(h => h.classList.remove('cur'));
    const h = hits[findIdx]; h.classList.add('cur');
    $('#waFindCount').textContent = (findIdx + 1) + ' of ' + hits.length;
    if (scroll) h.scrollIntoView({ block: 'center' });
  }
  function refreshFind(keep) {
    const box = $('#waMsgs'), c = $('#waFindCount'); if (!box || !c) return;
    waClearMarks(box);
    if (!findTerm) { c.textContent = ''; return; }
    waMarkText(box, findTerm);
    const hits = box.querySelectorAll('mark.wa-hit');
    if (!hits.length) { findIdx = -1; c.textContent = 'No matches'; return; }
    if (!keep || findIdx < 0 || findIdx >= hits.length) findIdx = hits.length - 1;
    setCur(hits, !keep);
  }
  function stepFind(d) {
    const box = $('#waMsgs'); if (!box) return;
    const hits = box.querySelectorAll('mark.wa-hit'); if (!hits.length) return;
    findIdx = (findIdx + d + hits.length) % hits.length; setCur(hits, true);
  }
  function toggleFind(force) {
    const bar = $('#waFind'); if (!bar) return;
    const open = typeof force === 'boolean' ? force : bar.classList.contains('hidden');
    bar.classList.toggle('hidden', !open);
    if (open) $('#waFindQ').focus();
    else { findTerm = ''; findIdx = -1; $('#waFindQ').value = ''; refreshFind(); }
  }
  function bindFind() {
    const q = $('#waFindQ'); if (!q) return;
    q.oninput = debounce(async () => {
      findTerm = q.value.trim(); findIdx = -1;
      if (findTerm && hasMore) { $('#waFindCount').textContent = 'Searching history…'; try { await loadAllOlder(); } catch (e) { toast(e.message || 'Could not load older messages', true); } }
      refreshFind(false);
    }, 250);
    q.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? 1 : -1); }
      if (e.key === 'Escape') { e.stopPropagation(); toggleFind(false); }
    };
    $('#waFindPrev').onclick = () => stepFind(-1);
    $('#waFindNext').onclick = () => stepFind(1);
    $('#waFindClose').onclick = () => toggleFind(false);
  }

  async function loadChat() {
    const chat = $('#waChat');
    if (!selId) return;
    try {
      const { data: c } = await must(sb.from('wa_conversations').select('*').eq('id', selId).maybeSingle());
      if (!c) { chat.innerHTML = '<div class="empty">Conversation not found</div>'; return; }
      conv = c;
      const r = await must(sb.from('wa_messages').select('*').eq('conversation_id', selId).order('created_at', { ascending: false }).limit(MSG_PAGE));
      msgs = r.data.reverse(); hasMore = r.data.length === MSG_PAGE;
      chat.innerHTML = `<div class="wa-head" id="waHead"></div>
        <div class="wa-find hidden" id="waFind"><input id="waFindQ" type="search" placeholder="Search this conversation" autocomplete="off" enterkeyhint="search"><span class="muted small" id="waFindCount"></span><button class="btn btn-sm btn-icon" id="waFindPrev" type="button" aria-label="Older match" title="Older match" data-nobusy>${icon('up')}</button><button class="btn btn-sm btn-icon" id="waFindNext" type="button" aria-label="Newer match" title="Newer match" data-nobusy>${icon('down')}</button><button class="btn btn-sm btn-icon" id="waFindClose" type="button" aria-label="Close search" title="Close" data-nobusy>${icon('x')}</button></div>
        <div class="wa-info hidden" id="waInfo"></div>
        <div class="wa-msgs" id="waMsgs">${hasMore ? '<button class="btn btn-sm" id="older" style="align-self:center">Load earlier messages</button>' : ''}${msgs.length ? msgs.map(msgHtml).join('') : '<div class="empty">No messages</div>'}</div>
        <div id="waComposer"></div>`;
      renderHead(); renderComposer(); bindFind();
      const box = $('#waMsgs'); watchMedia(box); box.scrollTop = box.scrollHeight;
      const older = $('#older');
      if (older) older.onclick = async () => {
        const first = msgs[0];
        const rr = await must(sb.from('wa_messages').select('*').eq('conversation_id', selId).lt('created_at', first.created_at).order('created_at', { ascending: false }).limit(MSG_PAGE));
        const done = rr.data.length < MSG_PAGE, batch = rr.data.reverse();
        const prev = box.scrollHeight;
        msgs = [...batch, ...msgs];
        older.insertAdjacentHTML('afterend', batch.map(msgHtml).join(''));
        if (done) older.remove();
        watchMedia(box); box.scrollTop = box.scrollHeight - prev;
      };
    } catch (e) { chat.innerHTML = `<div class="error">${esc(e.message || e)}</div>`; }
  }

  /* ----- realtime ----- */
  onRealtime((table, p) => {
    const row = p.new;
    if (table === 'wa_messages' && row) {
      if (row.error_message) errConv.add(row.conversation_id);
      if (row.conversation_id === selId) {
        if (p.eventType === 'INSERT') appendMsg(row);
        else if (p.eventType === 'UPDATE') {
          const el = document.querySelector(`.msg[data-id="${row.id}"]`);
          if (el) { const i = msgs.findIndex(x => x.id === row.id); if (i >= 0) msgs[i] = row; el.outerHTML = msgHtml(row); watchMedia($('#waMsgs')); if (findTerm) refreshFind(true); }
        }
      }
      softList();
    }
    if (table === 'wa_conversations' && row) {
      if (conv && row.id === conv.id) { conv = { ...conv, ...row }; renderHead(); renderComposer(); }
      softList();
    }
  });

  renderChips();
  await Promise.all([loadList(), loadChat()]);
  livePoll(async () => {
    await loadList();
    if (!conv || !selId) return;
    const r = await must(sb.from('wa_messages').select('*').eq('conversation_id', selId).order('created_at', { ascending: false }).limit(20));
    r.data.reverse().forEach(m => {
      const i = msgs.findIndex(x => x.id === m.id);
      if (i < 0) appendMsg(m);
      else if (msgs[i].delivery_status !== m.delivery_status || msgs[i].error_message !== m.error_message) {
        msgs[i] = m;
        const el = document.querySelector(`.msg[data-id="${m.id}"]`);
        if (el) { el.outerHTML = msgHtml(m); watchMedia($('#waMsgs')); if (findTerm) refreshFind(true); }
      }
    });
  });
}
