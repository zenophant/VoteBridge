'use strict';
/* VoteBridge Admin — Evidence & AI Analysis page */

function aiHeadline(a) {
  const f = a.findings || {};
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

  async function load() {
    const box = $('#elist');
    try {
      let q = sb.from('evidence').select('*,barrier_reports(id,reference_code,status,barrier_type,polling_units(name,code))', { count: 'exact' });
      if (f.type) q = q.eq('media_type', f.type);
      q = q.order('created_at', { ascending: false }).range(f.page * PAGE, f.page * PAGE + PAGE - 1);
      const { data, count } = await must(q);
      const ids = data.map(e => e.id);
      const [ai, urls] = await Promise.all([
        ids.length ? must(sb.from('ai_analyses').select('*').in('evidence_id', ids)) : Promise.resolve({ data: [] }),
        Promise.all(data.map(e => signedUrl(e.storage_path)))
      ]);
      const cards = data.map((e, i) => {
        const u = urls[i], r = e.barrier_reports, a = ai.data.filter(x => x.evidence_id === e.id);
        let media;
        if (!u) media = '<div class="error" style="margin:10px">Could not load this file.</div>';
        else if (e.media_type === 'image') media = `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Evidence image" loading="lazy"></a>`;
        else if (e.media_type === 'audio') media = `<div style="padding:14px"><audio controls src="${esc(u)}" style="width:100%"></audio></div>`;
        else if (e.media_type === 'video') media = `<video controls src="${esc(u)}" style="width:100%"></video>`;
        else media = `<div style="padding:14px"><a href="${esc(u)}" target="_blank" rel="noopener">Open ${esc(e.media_type)} file</a></div>`;
        return `<div class="card ev-card">
          ${media}
          <div class="ev-body">
            <div class="head-line">${a.length ? '<span class="badge b-purple">AI analysed</span>' : '<span class="badge b-gray">Not analysed</span>'}<span class="badge b-gray">${esc(pretty(e.media_type))}</span></div>
            ${a.length ? `<div class="small" style="margin-top:6px"><b>AI:</b> ${esc(aiHeadline(a[0]))}</div>
              <details style="margin-top:6px"><summary class="small" style="cursor:pointer">Full AI analysis</summary>${a.map(renderAI).join('')}</details>` : ''}
            <div class="small muted" style="margin-top:8px">
              ${r ? `<a class="mono" href="#/reports/${r.id}">${esc(r.reference_code)}</a> · ${esc(r.polling_units?.name || '')}` : 'Not linked to a report'}<br>${fmtDT(e.created_at)}
            </div>
          </div></div>`;
      }).join('');
      box.innerHTML = (cards ? `<div class="ev-grid">${cards}</div>` : '<div class="card empty">No evidence files yet</div>') + `<div class="card" style="margin-top:14px">${pager(count || 0, f.page)}</div>`;
      bindList(box, p => { f.page = p; load(); });
    } catch (e) { box.innerHTML = `<div class="card error">${esc(e.message || e)}</div>`; }
  }
  await load();
}
