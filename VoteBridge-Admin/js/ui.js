'use strict';
/* VoteBridge Admin — shared UI helpers: busy buttons, confirm box, copy, CSV, readable audit text */

/* ---------- cleanups (timers etc.) that must stop when you leave a page ---------- */
let CLEANUPS = [];
function onCleanup(fn) { CLEANUPS.push(fn); }
function runCleanups() { const c = CLEANUPS; CLEANUPS = []; c.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } }); }

/* ---------- loading text on buttons: "Save" -> "Saving..." ---------- */
const BUSY_VERBS = new Set('save add send record create assign update load export sign copy reveal turn ask start take hand confirm delete remove keep change apply submit reset search refresh approve set unblock block'.split(' '));
function ingWord(w) {
  const l = w.toLowerCase();
  if (/[^aeiou]e$/.test(l)) return w.slice(0, -1) + 'ing';
  if (/^(set)$/.test(l)) return w + 't' + 'ing';
  return w + 'ing';
}
function busyLabel(text) {
  text = (text || '').trim();
  if (!text) return 'Working';
  const [w, ...rest] = text.split(/\s+/);
  if (!BUSY_VERBS.has(w.toLowerCase())) return 'Working';
  return [ingWord(w), ...rest].join(' ');
}
function setBusy(el) {
  if (el._busy) return;
  el._busy = { html: el.innerHTML, disabled: el.disabled };
  if (el.tagName === 'BUTTON') {
    const label = el.dataset.busy || busyLabel(el.textContent);
    if (el.textContent.trim()) { el.style.minWidth = el.offsetWidth + 'px'; el.textContent = label; }
    el.classList.add('busy');
  }
  el.disabled = true;
}
function clearBusy(el) {
  const b = el._busy; if (!b) return;
  el._busy = null;
  if (el.tagName === 'BUTTON') { el.innerHTML = b.html; el.classList.remove('busy'); el.style.minWidth = ''; }
  el.disabled = b.disabled;
}
function busyWhile(ev, host, promise) {
  let t = null;
  if (ev.type === 'submit') t = ev.submitter || host.querySelector('button[type=submit],button:not([type])');
  else if (ev.type === 'click') t = host.closest && host.closest('button');
  else if (ev.type === 'change') t = host;
  if (!t || t.dataset.nobusy !== undefined || t._busy) return;
  setBusy(t);
  promise.then(() => clearBusy(t), () => clearBusy(t));
}
/* Any handler assigned with el.onclick / onsubmit / onchange that returns a promise gets the busy state automatically */
['onsubmit', 'onclick', 'onchange'].forEach(name => {
  const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
  if (!d || !d.set) return;
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true, enumerable: d.enumerable, get: d.get,
    set(fn) {
      if (typeof fn !== 'function') return d.set.call(this, fn);
      d.set.call(this, function (ev) {
        const r = fn.call(this, ev);
        if (r && typeof r.then === 'function') busyWhile(ev, this, r);
        return r;
      });
    }
  });
});

/* ---------- confirmation prompt ---------- */
function confirmBox(title, message, okLabel = 'Confirm', danger = false) {
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.className = 'confirm-ov';
    ov.innerHTML = `<div class="confirm-box" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
      <h2>${esc(title)}</h2><p>${esc(message)}</p>
      <div class="confirm-actions"><button type="button" class="btn" data-x="0">Cancel</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-x="1">${esc(okLabel)}</button></div></div>`;
    const done = v => { document.removeEventListener('keydown', key, true); ov.remove(); resolve(v); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    ov.addEventListener('click', e => { if (e.target === ov) done(false); const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === '1'); });
    document.addEventListener('keydown', key, true);
    document.body.append(ov);
    ov.querySelector('[data-x="1"]').focus();
  });
}

/* ---------- back link + copy buttons ---------- */
const backLink = (href, label) => `<a class="back" href="${href}">${icon('back')}<span>${esc(label)}</span></a>`;
const copyBtn = (text, label = 'text') => `<button type="button" class="copy-btn" data-copy="${esc(text)}" title="Copy ${esc(label)}" aria-label="Copy ${esc(label)}">${icon('copy')}</button>`;
const copyFromBtn = (sel, label = 'text') => `<button type="button" class="copy-btn" data-copy-from="${esc(sel)}" title="Copy ${esc(label)}" aria-label="Copy ${esc(label)}">${icon('copy')}</button>`;
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {
    try { const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0;top:0'; document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (e2) { return false; }
  }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy],[data-copy-from]');
  if (!b) return;
  e.preventDefault();
  let t = b.dataset.copy;
  if (b.dataset.copyFrom) { const src = document.querySelector(b.dataset.copyFrom); t = src ? (src.dataset.full || src.innerText) : ''; }
  const ok = await copyText(t || '');
  toast(ok ? 'Copied' : 'Could not copy', !ok);
  if (ok) { const old = b.innerHTML; b.innerHTML = icon('check'); b.classList.add('done'); setTimeout(() => { b.innerHTML = old; b.classList.remove('done'); }, 1200); }
});

/* ---------- CSV export ---------- */
function csvCell(v) {
  if (v == null) return '';
  v = String(v);
  if (/^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v = "'" + v;   // stop spreadsheet formula injection
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
function downloadCSV(name, header, rows) {
  const body = [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name + '-' + dayKey(new Date()) + '.csv';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
async function fetchAll(make) {
  const out = [];
  for (let from = 0; out.length < 50000; from += 1000) {
    const { data } = await must(make().range(from, from + 999));
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
const exportBtn = (id, label = 'Export CSV') => `<button class="btn btn-sm" id="${id}" type="button" data-busy="Exporting CSV">${icon('download')}<span>${esc(label)}</span></button>`;
const iso = d => d ? new Date(d).toISOString().replace('T', ' ').slice(0, 16) : '';
async function runExport(name, header, make, toRow) {
  const rows = await fetchAll(make);
  if (!rows.length) return toast('Nothing to export for these filters', true);
  downloadCSV(name, header, rows.map(toRow));
  toast('Exported ' + rows.length + ' row' + (rows.length === 1 ? '' : 's'));
}

/* ---------- readable names ---------- */
const ENTITY = { barrier_reports: 'Report', review_decisions: 'Review decision', barrier_cases: 'Case', case_events: 'Case update', assistance_requests: 'Assistance request', accessibility_assessments: 'Assessment', accessibility_observations: 'Observation', polling_units: 'Polling unit', wa_conversations: 'WhatsApp conversation', wa_messages: 'WhatsApp message', profiles: 'Staff profile', evidence: 'Evidence', ai_analyses: 'AI analysis' };
const entityLabel = t => ENTITY[t] || pretty(t);
const ACTION = { INSERT: 'Created', UPDATE: 'Changed', DELETE: 'Deleted' };
const actionLabel = a => ACTION[a] || pretty(String(a || '').toLowerCase());
const STATUS_BY_ENTITY = { barrier_reports: REPORT_STATUS, barrier_cases: CASE_STATUS, assistance_requests: ASSIST_STATUS, accessibility_observations: OBS_STATUS, accessibility_assessments: ASSESS_STATUS };
const FIELD_LABEL = { assigned_to: 'Assigned to', owner_id: 'Case owner', human_takeover: 'Human takeover', taken_over_by: 'Taken over by', taken_over_at: 'Taken over at', takeover_expires_at: 'Takeover ends', verification_status: 'Review status', reviewed_by: 'Reviewed by', reviewed_at: 'Reviewed at', assessor_id: 'Assessor', is_blocked: 'Blocked', current_state: 'Chat step', active_flow: 'Chat flow', corrective_action: 'Planned action', barrier_type: 'Barrier type', resolved_at: 'Resolved at', closed_at: 'Closed at' };
const AUDIT_HIDE = new Set(['updated_at', 'created_at', 'id', 'last_message_at', 'context', 'search_text']);
const fieldLabel = k => FIELD_LABEL[k] || pretty(String(k).replace(/_id$/, '').replace(/_at$/, ' time')).replace(/^—$/, k);
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function auditVal(k, v, entity) {
  if (v == null || v === '') return 'none';
  if (typeof v === 'boolean') return k === 'human_takeover' ? (v ? 'On' : 'Off') : (v ? 'Yes' : 'No');
  if (typeof v === 'object') return 'updated';
  v = String(v);
  if (ISO_RE.test(v)) return fmtDT(v);
  if (UUID_RE.test(v)) return people[v] || 'a record';
  if (k === 'status' || k === 'verification_status') return ((STATUS_BY_ENTITY[entity] || {})[v] || [pretty(v)])[0];
  if (/^[a-z]+(_[a-z]+)+$/.test(v) || /^[a-z]+$/.test(v) && v.length < 20) return pretty(v);
  return trunc(v, 80);
}
/* Human-readable "what changed" HTML for one audit row */
function auditSummary(a) {
  const note = a.details?.note ? esc(a.details.note) : '';
  if (a.action === 'INSERT') return note || 'Created';
  if (a.action === 'DELETE') return 'Deleted';
  const ch = a.details?.changed || {};
  const parts = Object.entries(ch).filter(([k]) => !AUDIT_HIDE.has(k))
    .map(([k, v]) => `<div class="chg"><b>${esc(fieldLabel(k))}</b>: ${esc(auditVal(k, v.from, a.entity_type))} <span class="arr">to</span> ${esc(auditVal(k, v.to, a.entity_type))}</div>`);
  return parts.length ? parts.join('') : (note || 'Updated');
}


/* ---------- typing paragraphs: on phones Enter starts a new line (no Shift key); on computers Enter sends ---------- */
function enterSends() { return !(window.matchMedia && matchMedia('(pointer: coarse)').matches); }
function autoGrow(ta, max = 140) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, max) + 'px'; }
function bindComposerKeys(ta, submit) {
  ta.setAttribute('enterkeyhint', enterSends() ? 'send' : 'enter');
  ta.addEventListener('input', () => autoGrow(ta));
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && enterSends()) { e.preventDefault(); submit(); } });
}
