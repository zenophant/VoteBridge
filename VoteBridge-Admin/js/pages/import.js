'use strict';
/* VoteBridge Admin — bulk CSV import (polling units, accessibility observations). Admin only. */

const IMPORT_MAX_ROWS = 20000;

function parseCSV(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (const ch of first) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]++; }
  const delim = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  const rows = []; let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += c;
    } else if (c === '"' && cell === '') inQ = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}

const impNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const impNum = v => (v === '' || v == null) ? null : (/^-?\d+(\.\d+)?$/.test(v) ? parseFloat(v) : NaN);

const IMPORT_TYPES = {
  units: {
    label: 'Polling units',
    help: 'One row per polling unit. Required columns: code, name, state, lga. Optional: ward, address, latitude, longitude, data_source.',
    fields: [
      { key: 'code', label: 'Code', required: true, alias: ['code', 'pu code', 'polling unit code', 'pu number', 'delimitation', 'delimitation code', 'pu id'] },
      { key: 'name', label: 'Name', required: true, alias: ['name', 'polling unit', 'polling unit name', 'pu name'] },
      { key: 'state', label: 'State', required: true, alias: ['state'] },
      { key: 'lga', label: 'LGA', required: true, alias: ['lga', 'local government', 'local government area', 'lga name'] },
      { key: 'ward', label: 'Ward', alias: ['ward', 'ward name', 'registration area', 'ra'] },
      { key: 'address', label: 'Address', alias: ['address', 'full address', 'location'] },
      { key: 'latitude', label: 'Latitude', alias: ['latitude', 'lat'] },
      { key: 'longitude', label: 'Longitude', alias: ['longitude', 'lng', 'long', 'lon'] },
      { key: 'data_source', label: 'Data source', alias: ['data source', 'source'] }
    ],
    preview: ['code', 'name', 'state', 'lga', 'ward'],
    template: [['code', 'name', 'state', 'lga', 'ward', 'address', 'latitude', 'longitude', 'data_source'], ['SAMPLE-001', 'Sample polling unit (delete this row)', 'Katsina', 'Dutsin-Ma', 'Dutsin-Ma I', 'Near the central market', '12.4539', '7.4961', 'Field visit']],
    check(r) {
      const e = [];
      const lat = impNum(r.latitude), lng = impNum(r.longitude);
      if (Number.isNaN(lat) || (lat != null && (lat < -90 || lat > 90))) e.push('Latitude must be a number between -90 and 90');
      if (Number.isNaN(lng) || (lng != null && (lng < -180 || lng > 180))) e.push('Longitude must be a number between -180 and 180');
      if ((r.latitude === '') !== (r.longitude === '')) e.push('Latitude and longitude must be given together');
      return e;
    },
    finish(r) {
      return { code: r.code, name: r.name, state: r.state, lga: r.lga, ward: r.ward || null, address: r.address || null, latitude: impNum(r.latitude), longitude: impNum(r.longitude), data_source: r.data_source || null };
    }
  },
  observations: {
    label: 'Accessibility observations',
    help: 'One row per finding about a polling unit that already exists. Required columns: polling_unit_code, feature, finding. Optional: notes. Rows are saved as "Reported" so a reviewer can confirm them later.',
    fields: [
      { key: 'code', label: 'Polling unit code', required: true, alias: ['polling unit code', 'pu code', 'code', 'unit code', 'polling unit'] },
      { key: 'feature', label: 'Feature', required: true, alias: ['feature', 'item'] },
      { key: 'finding', label: 'Finding', required: true, alias: ['finding', 'observation', 'result'] },
      { key: 'notes', label: 'Notes', alias: ['notes', 'note', 'comment', 'comments'] }
    ],
    preview: ['code', 'feature', 'finding'],
    template: [['polling_unit_code', 'feature', 'finding', 'notes'], ['SAMPLE-001', 'Ramp', 'Ramp present, gentle slope', 'Checked on field visit (delete this row)']],
    check(r) {
      const e = [];
      if (r.finding.length > 500) e.push('Finding is longer than 500 characters');
      if (r.notes && r.notes.length > 1000) e.push('Notes are longer than 1000 characters');
      return e;
    },
    finish(r) { return { code: r.code, feature: r.feature, finding: r.finding, notes: r.notes || null }; }
  }
};

/* turn raw CSV rows into { good, bad, mapping, ignored, missing } */
function analyseImport(type, raw) {
  const T = IMPORT_TYPES[type];
  const head = raw[0].map(impNorm), used = new Set(), idx = {}, mapping = [];
  T.fields.forEach(f => {
    const names = [impNorm(f.label), f.key, ...f.alias];
    const i = head.findIndex((h, n) => !used.has(n) && names.includes(h));
    if (i >= 0) { used.add(i); idx[f.key] = i; mapping.push([f.label, raw[0][i]]); }
  });
  const missing = T.fields.filter(f => f.required && !(f.key in idx)).map(f => f.label);
  const ignored = raw[0].filter((_, n) => !used.has(n) && String(raw[0][n]).trim());
  const out = { good: [], bad: [], mapping, ignored, missing, total: raw.length - 1 };
  if (missing.length) return out;
  const seen = new Map();
  raw.slice(1).forEach((cells, n) => {
    const line = n + 2, r = {};
    T.fields.forEach(f => { r[f.key] = f.key in idx ? String(cells[idx[f.key]] ?? '').replace(/\s+/g, ' ').trim() : ''; });
    const errs = [];
    T.fields.filter(f => f.required).forEach(f => { if (!r[f.key]) errs.push(f.label + ' is empty'); });
    if (!errs.length) errs.push(...T.check(r));
    if (type === 'units' && r.code) { if (seen.has(r.code)) errs.push('Same code as row ' + seen.get(r.code) + ' in this file'); else seen.set(r.code, line); }
    if (errs.length) out.bad.push({ line, reason: errs.join('; '), cells }); else out.good.push(T.finish(r));
  });
  return out;
}

async function impChunks(list, size, fn) { for (let i = 0; i < list.length; i += size) await fn(list.slice(i, i + size), i); }

async function importUnits(rows, mode, say) {
  const res = { added: 0, updated: 0, skipped: 0, failed: [] }, existing = new Map();
  say('Checking which codes already exist…', 0);
  await impChunks(rows.map(r => r.code), 100, async chunk => {
    const { data, error } = await sb.from('polling_units').select('id,code,name,state,lga,ward,address,latitude,longitude,data_source').in('code', chunk);
    if (error) throw error;
    (data || []).forEach(u => existing.set(u.code, u));
  });
  const fresh = rows.filter(r => !existing.has(r.code)), dupes = rows.filter(r => existing.has(r.code));
  const total = fresh.length + (mode === 'update' ? dupes.length : 0); let done = 0;
  if (mode !== 'update') res.skipped = dupes.length;
  await impChunks(fresh, 500, async chunk => {
    const { error } = await sb.from('polling_units').insert(chunk);
    if (!error) res.added += chunk.length;
    else for (const r of chunk) {
      const { error: e2 } = await sb.from('polling_units').insert(r);
      if (e2) res.failed.push({ code: r.code, reason: e2.code === '23505' ? 'Code already exists' : e2.message }); else res.added++;
    }
    done += chunk.length; say('Importing…', done / total);
  });
  if (mode === 'update') {
    const merged = dupes.map(r => { const m = { ...existing.get(r.code) }; Object.keys(r).forEach(k => { if (r[k] !== null && r[k] !== '') m[k] = r[k]; }); return m; });
    await impChunks(merged, 200, async chunk => {
      const { error } = await sb.from('polling_units').upsert(chunk, { onConflict: 'id' });
      if (!error) res.updated += chunk.length;
      else for (const m of chunk) {
        const { id, ...rest } = m;
        const { error: e2 } = await sb.from('polling_units').update(rest).eq('id', id);
        if (e2) res.failed.push({ code: m.code, reason: e2.message }); else res.updated++;
      }
      done += chunk.length; say('Updating…', done / total);
    });
  }
  return res;
}

async function importObservations(rows, say) {
  const res = { added: 0, failed: [] }, units = new Map(), assess = new Map();
  say('Finding polling units…', 0);
  await impChunks([...new Set(rows.map(r => r.code))], 100, async chunk => {
    const { data, error } = await sb.from('polling_units').select('id,code').in('code', chunk);
    if (error) throw error;
    (data || []).forEach(u => units.set(u.code, u.id));
  });
  const ok = [];
  rows.forEach(r => { if (units.has(r.code)) ok.push(r); else res.failed.push({ code: r.code, reason: 'No polling unit with this code' }); });
  const unitIds = [...new Set(ok.map(r => units.get(r.code)))];
  await impChunks(unitIds, 100, async chunk => {
    const { data, error } = await sb.from('accessibility_assessments').select('id,polling_unit_id,created_at').in('polling_unit_id', chunk).order('created_at', { ascending: false });
    if (error) throw error;
    (data || []).forEach(a => { if (!assess.has(a.polling_unit_id)) assess.set(a.polling_unit_id, a.id); });
  });
  await impChunks(unitIds.filter(id => !assess.has(id)), 200, async chunk => {
    const { data, error } = await sb.from('accessibility_assessments').insert(chunk.map(id => ({ polling_unit_id: id, status: 'in_progress', assessor_id: me.id }))).select('id,polling_unit_id');
    if (error) throw error;
    (data || []).forEach(a => assess.set(a.polling_unit_id, a.id));
  });
  const recs = ok.map(r => ({ code: r.code, row: { assessment_id: assess.get(units.get(r.code)), feature: r.feature, finding: r.finding, notes: r.notes, verification_status: 'reported' } }));
  let done = 0;
  await impChunks(recs, 500, async chunk => {
    const { error } = await sb.from('accessibility_observations').insert(chunk.map(c => c.row));
    if (!error) res.added += chunk.length;
    else for (const c of chunk) {
      const { error: e2 } = await sb.from('accessibility_observations').insert(c.row);
      if (e2) res.failed.push({ code: c.code, reason: e2.message }); else res.added++;
    }
    done += chunk.length; say('Importing…', done / recs.length);
  });
  return res;
}

function openImport(initial = 'units') {
  let type = initial, parsed = null;
  openModal('Import from CSV', `<div class="imp">
    <label>What are you importing?<select id="impType">${opts(Object.entries(IMPORT_TYPES).map(([k, v]) => [k, v.label]), type)}</select></label>
    <div class="muted small" id="impHelp"></div>
    <div><button class="btn btn-sm" id="impTpl" type="button" data-nobusy>${icon('download')}<span>Download template</span></button></div>
    <label class="imp-drop" id="impDrop"><input type="file" id="impFile" accept=".csv,.txt,text/csv" hidden><b>Choose a CSV file</b><span>or drop it here</span><span class="small muted">Up to ${IMPORT_MAX_ROWS.toLocaleString()} rows. In Excel: Save As, then CSV. Format code columns as Text so leading zeros stay.</span></label>
    <div id="impOut"></div></div>`);
  const out = $('#impOut');
  const help = () => { $('#impHelp').textContent = IMPORT_TYPES[type].help; };
  help();
  $('#impType').onchange = e => { type = e.target.value; parsed = null; out.innerHTML = ''; $('#impFile').value = ''; help(); };
  $('#impTpl').onclick = () => { const t = IMPORT_TYPES[type].template; downloadCSV(type === 'units' ? 'polling-units-template' : 'observations-template', t[0], t.slice(1)); };
  const drop = $('#impDrop');
  ['dragenter', 'dragover'].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) readFile(f); });
  $('#impFile').onchange = e => { const f = e.target.files[0]; if (f) readFile(f); };

  async function readFile(file) {
    out.innerHTML = '<div class="muted">Reading file…</div>';
    if (file.size > 12 * 1024 * 1024) { out.innerHTML = '<div class="error">This file is larger than 12 MB. Split it into smaller files.</div>'; return; }
    let raw;
    try { raw = parseCSV(await file.text()); } catch (e) { out.innerHTML = '<div class="error">Could not read this file.</div>'; return; }
    if (raw.length < 2) { out.innerHTML = '<div class="error">No data rows found. The first row must be the column names.</div>'; return; }
    if (raw.length - 1 > IMPORT_MAX_ROWS) { out.innerHTML = `<div class="error">This file has ${(raw.length - 1).toLocaleString()} rows. The limit is ${IMPORT_MAX_ROWS.toLocaleString()} per file. Split it and import the parts one by one.</div>`; return; }
    parsed = analyseImport(type, raw);
    renderPreview(file.name);
  }

  function renderPreview(name) {
    const T = IMPORT_TYPES[type], p = parsed;
    if (p.missing.length) {
      out.innerHTML = `<div class="error">Missing required column${p.missing.length > 1 ? 's' : ''}: <b>${esc(p.missing.join(', '))}</b>.<br>Columns in your file: ${esc(parsedHeader(p) || '—')}. Download the template to see the expected names.</div>`;
      return;
    }
    const cols = T.preview.map(k => T.fields.find(f => f.key === k));
    out.innerHTML = `
      <div class="muted small">${esc(name)} · matched: ${p.mapping.map(([l, h]) => esc(l) + ' ← ' + esc(h)).join(', ')}${p.ignored.length ? ' · ignored: ' + esc(p.ignored.join(', ')) : ''}</div>
      <div class="imp-sum"><span class="badge b-gray">${p.total.toLocaleString()} rows read</span><span class="badge b-green">${p.good.length.toLocaleString()} ready</span>${p.bad.length ? `<span class="badge b-red">${p.bad.length.toLocaleString()} with problems</span>` : ''}</div>
      ${p.good.length ? `<div class="table-wrap"><table style="min-width:520px"><thead><tr>${cols.map(c => `<th>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${p.good.slice(0, 6).map(r => `<tr>${T.preview.map(k => `<td>${esc(r[k] || '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div><div class="muted small">Showing the first ${Math.min(6, p.good.length)} ready rows.</div>` : ''}
      ${p.bad.length ? `<div class="note warn"><b>Rows that will be skipped</b></div><div class="table-wrap"><table class="imp-err" style="min-width:480px"><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>${p.bad.slice(0, 8).map(b => `<tr><td>${b.line}</td><td>${esc(b.reason)}</td></tr>`).join('')}</tbody></table></div>
        <div class="head-line"><span class="muted small">${p.bad.length > 8 ? `+ ${p.bad.length - 8} more. ` : ''}</span><button class="btn btn-sm" id="impBad" type="button" data-nobusy>Download problem rows</button></div>` : ''}
      ${type === 'units' && p.good.length ? `<div class="form"><label class="opt"><input type="radio" name="impMode" value="skip" checked><span><b>Skip codes that already exist</b><br><span class="muted small">Safest. Existing polling units are left alone.</span></span></label>
        <label class="opt"><input type="radio" name="impMode" value="update"><span><b>Update codes that already exist</b><br><span class="muted small">Fills in the columns from your file. Empty cells never erase existing data.</span></span></label></div>` : ''}
      <div id="impProg"></div>
      <div class="head-line" style="margin-top:6px"><button class="btn btn-primary" id="impGo" type="button" data-busy="Importing" ${p.good.length ? '' : 'disabled'}>Import ${p.good.length.toLocaleString()} row${p.good.length === 1 ? '' : 's'}</button></div>`;
    const bad = $('#impBad');
    if (bad) bad.onclick = () => downloadCSV('import-problems', ['Row', 'Problem', 'Original values'], p.bad.map(b => [b.line, b.reason, b.cells.join(' | ')]));
    const go = $('#impGo');
    if (go) go.onclick = async () => {
      const mode = (document.querySelector('input[name=impMode]:checked') || {}).value || 'skip';
      if (!await confirmBox('Start the import?', `${p.good.length.toLocaleString()} ${T.label.toLowerCase()} will be saved${type === 'units' && mode === 'update' ? ', and existing codes will be updated' : ''}. Changes are written to the audit log.`, 'Import')) return;
      const prog = $('#impProg');
      const say = (t, frac) => { prog.innerHTML = `<div class="small muted" style="margin-bottom:4px">${esc(t)}</div><div class="imp-bar"><i style="width:${Math.round((frac || 0) * 100)}%"></i></div>`; };
      let res;
      try { res = type === 'units' ? await importUnits(p.good, mode, say) : await importObservations(p.good, say); }
      catch (e) { prog.innerHTML = `<div class="error">Import stopped: ${esc(e.message || e)}. Rows saved before this point are kept. You can run the file again and skip existing rows.</div>`; return; }
      OPTS = null;
      if (type === 'units' && $('#ulist') && typeof loadUnits === 'function') loadUnits();
      const lines = [type === 'units' ? `${res.added} added` : `${res.added} saved`];
      if (res.updated) lines.push(`${res.updated} updated`);
      if (res.skipped) lines.push(`${res.skipped} skipped (already exist)`);
      if (res.failed.length) lines.push(`${res.failed.length} failed`);
      toast('Import finished: ' + lines.join(', '), !!res.failed.length && !res.added && !res.updated);
      out.innerHTML = `<div class="note ${res.failed.length ? 'warn' : ''}"><b>Import finished.</b> ${esc(lines.join(' · '))}</div>
        ${res.failed.length ? `<div class="table-wrap"><table style="min-width:420px"><thead><tr><th>Code</th><th>Problem</th></tr></thead><tbody>${res.failed.slice(0, 10).map(f => `<tr><td class="mono">${esc(f.code)}</td><td>${esc(f.reason)}</td></tr>`).join('')}</tbody></table></div><button class="btn btn-sm" id="impFail" type="button" data-nobusy>Download failed rows</button>` : ''}
        <div class="head-line" style="margin-top:8px"><button class="btn btn-primary" id="impDone" type="button" data-nobusy>Done</button></div>`;
      $('#impDone').onclick = closeModal;
      const ff = $('#impFail'); if (ff) ff.onclick = () => downloadCSV('import-failed', ['Code', 'Problem'], res.failed.map(f => [f.code, f.reason]));
    };
  }
  function parsedHeader(p) { return p.mapping.map(m => m[1]).concat(p.ignored).join(', '); }
}
