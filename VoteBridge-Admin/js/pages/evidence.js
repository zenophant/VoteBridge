'use strict';
/* VoteBridge Admin — Evidence & AI Analysis page */

function aiHeadline(a) {
  const f = a.findings || {};
  if (f.summary_en) return f.summary_en;
  if (Array.isArray(f.observations) && f.observations.length) return f.observations[0];
  const first = Object.values(f).find(v => typeof v === 'string' && v);
  return first || 'Analysis recorded.';
}

async function pageEvidence() {
  const f = F.evidence;
  view(`
  <div class="page-head"><h1>Evidence &amp; AI Analysis</h1></div>
  <div class="note ai" style="margin-bottom:14px">AI findings are generated to help reviewers. They are not verification. A human makes every official decision.</div>
  <div class="card filters">
    <label>File type<select id="etype">${opts([['image', 'Image'], ['audio', 'Audio'], ['video', 'Video'], ['document', 'Document'], ['other', 'Other']], f.type, 'All')}</select></label>
  </div>
  <div id="elist"><div class="card empty">Loading…</div></div>`);
  $('#etype').onchange = e => { f.type = e.target.value; f.page = 0; load(); };

  async function load(soft) {
    const box = $('#elist');
    if (soft && box.querySelector('details[open]')) return;
    try {
      let q = sb.from('evidence').select('*,barrier_reports(id,reference_code,status,barrier_type,polling_units(name,code))', { count: 'exact' });
      if (f.type) q = q.eq('media_type', f.type);
      q = q.order('created_at', { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
      const { data, count } = await must(q);
      const ids = data.map(e => e.id);
      const ai = ids.length ? await must(sb.from('ai_analyses').select('*').in('evidence_id', ids)) : { data: [] };
      { const sig = JSON.stringify([ids, ai.data.map(x => x.id), count, f.page]); if (soft && box._sig === sig) return; box._sig = sig; }
      const urls = await Promise.all(data.map(e => signedUrl(e.storage_path)));
      const cards = data.map((e, i) => {
        const u = urls[i], r = e.barrier_reports, a = ai.data.filter(x => x.evidence_id === e.id).sort((x, y) => new Date(y.created_at) - new Date(x.created_at));
        const fresh = e.media_type === 'image' && Date.now() - new Date(e.created_at) < 180000;
        let media;
        if (!u) media = '<div class="error" style="margin:10px">Could not load this file.</div>';
        else if (e.media_type === 'image') media = `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Evidence image" loading="lazy"></a>`;
        else if (e.media_type === 'audio') media = `<div style="padding:14px"><audio controls src="${esc(u)}" style="width:100%"></audio></div>`;
        else if (e.media_type === 'video') media = `<video controls src="${esc(u)}" style="width:100%"></video>`;
        else media = `<div style="padding:14px"><a href="${esc(u)}" target="_blank" rel="noopener">Open ${esc(e.media_type)} file</a></div>`;
        return `<div class="card ev-card">
          ${media}
          <div class="ev-body">
            <div class="head-line">${a.length ? '' : (fresh ? '<span class="badge b-purple">Analysing…</span>' : '<span class="badge b-gray">Not analysed</span>')}<span class="badge b-gray">${esc(pretty(e.media_type))}</span></div>
            ${a.length ? renderAI(a[0]) + (a.length > 1 ? `<details><summary>Earlier analyses (${a.length - 1})</summary>${a.slice(1).map(x => renderAI(x)).join('')}</details>` : '') : ''}
            ${e.media_type === 'image' ? `<div style="margin-top:8px"><button class="btn btn-sm" type="button" data-ai="${e.id}" data-again="${a.length ? 1 : 0}">${a.length ? 'Run again' : 'Run AI analysis'}</button></div>` : ''}
            <div class="small muted" style="margin-top:8px">
              ${r ? `<a class="mono" href="#/reports/${r.id}">${esc(r.reference_code)}</a> · ${esc(r.polling_units?.name || '')}` : 'Not linked to a report'}<br>${fmtDT(e.created_at)}
            </div>
          </div></div>`;
      }).join('');
      box.innerHTML = (cards ? `<div class="ev-grid">${cards}</div>` : '<div class="card empty">No evidence files yet</div>') + `<div class="card" style="margin-top:14px">${pager(count || 0, f.page)}</div>`;
      bindList(box, p => { f.page = p; load(); });
      box.querySelectorAll('[data-ai]').forEach(b => b.onclick = async () => { b.dataset.busy = 'Analysing photo'; if (await runAI({ evidence_id: b.dataset.ai, force: b.dataset.again === '1' })) await load(); });
    } catch (e) { if (soft) throw e; box.innerHTML = `<div class="card error">${esc(e.message || e)}</div>`; }
  }
  await load();
  livePoll(() => load(true));
}
