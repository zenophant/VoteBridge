'use strict';
/* VoteBridge Admin — Analytics & Insights page */

const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmtHours = h => h == null ? '—' : (h < 48 ? h.toFixed(1) + ' hours' : (h / 24).toFixed(1) + ' days');
const countBy = (arr, fn) => { const m = {}; arr.forEach(x => { const k = fn(x); m[k] = (m[k] || 0) + 1; }); return m; };
const topN = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n);

async function pageAnalytics() {
  const [rep, dec, pus, asm, obs, cases, cev] = await Promise.all([
    must(sb.from('barrier_reports').select('id,status,barrier_type,created_at,polling_unit_id,polling_units(state,lga,code,name)').limit(10000)),
    must(sb.from('review_decisions').select('report_id,created_at').limit(10000)),
    must(sb.from('polling_units').select('id,code,name,state,lga').limit(10000)),
    must(sb.from('accessibility_assessments').select('polling_unit_id,status').limit(10000)),
    must(sb.from('accessibility_observations').select('verification_status').limit(10000)),
    must(sb.from('barrier_cases').select('id,status,opened_at,resolved_at').limit(10000)),
    must(sb.from('case_events').select('case_id,event_type').limit(10000))
  ]);
  const R = rep.data, total = R.length;

  // weekly trend (last 10 weeks, weeks start Monday)
  const wk = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const weeks = []; let w = wk(new Date()); for (let i = 0; i < 10; i++) { weeks.unshift(new Date(w)); w.setDate(w.getDate() - 7); }
  const wc = Object.fromEntries(weeks.map(x => [dayKey(x), 0]));
  R.forEach(r => { const k = dayKey(wk(r.created_at)); if (k in wc) wc[k]++; });
  const wmax = Math.max(1, ...Object.values(wc));
  const bars = weeks.map(x => { const v = wc[dayKey(x)]; return `<div class="bar" title="${v} reports, week of ${fmtD(x)}"><em>${v || ''}</em><i style="height:${(v / wmax) * 68}%"></i><span>${x.getDate()}/${x.getMonth() + 1}</span></div>`; }).join('');

  // breakdowns
  const byState = topN(countBy(R, r => r.polling_units?.state || 'Unknown'), 8);
  const byLga = topN(countBy(R, r => r.polling_units ? r.polling_units.lga + ', ' + r.polling_units.state : 'Unknown'), 8);
  const byBarrier = topN(countBy(R, r => r.barrier_type ? pretty(r.barrier_type) : 'Not specified'), 8);

  // review times
  const first = {}; dec.data.forEach(d => { if (!first[d.report_id] || d.created_at < first[d.report_id]) first[d.report_id] = d.created_at; });
  const times = R.filter(r => first[r.id]).map(r => (new Date(first[r.id]) - new Date(r.created_at)) / 3600e3).filter(h => h >= 0);
  const waiting = R.filter(r => ['submitted', 'under_review', 'evidence_needed'].includes(r.status));
  const oldest = waiting.length ? Math.max(...waiting.map(r => (Date.now() - new Date(r.created_at)) / 3600e3)) : null;

  // cases
  const C = cases.data;
  const fu = new Set(cev.data.filter(e => ['followup_evidence_requested', 'resolution_verified'].includes(e.event_type)).map(e => e.case_id));
  const resTimes = C.filter(c => c.resolved_at).map(c => (new Date(c.resolved_at) - new Date(c.opened_at)) / 3600e3).filter(h => h >= 0);

  // data coverage
  const best = {}; const rank = { unassessed: 0, in_progress: 1, assessed: 2, verified: 2 };
  asm.data.forEach(a => { if (!(a.polling_unit_id in best) || rank[a.status] > rank[best[a.polling_unit_id]]) best[a.polling_unit_id] = a.status; });
  const nAssessed = pus.data.filter(p => rank[best[p.id]] === 2).length;
  const nPartial = pus.data.filter(p => rank[best[p.id]] === 1).length;
  const nNone = pus.data.length - nAssessed - nPartial;
  const repByPU = countBy(R.filter(r => r.polling_unit_id), r => r.polling_unit_id);
  const gaps = pus.data.filter(p => repByPU[p.id] && !rank[best[p.id]]).sort((a, b) => repByPU[b.id] - repByPU[a.id]).slice(0, 6);
  const repeats = pus.data.filter(p => repByPU[p.id] >= 2).sort((a, b) => repByPU[b.id] - repByPU[a.id]).slice(0, 6);

  // verified vs reported
  const oc = countBy(obs.data.filter(o => o.verification_status !== 'unassessed'), o => o.verification_status);
  const oTotal = Object.values(oc).reduce((a, b) => a + b, 0);

  // rule-based patterns
  const grp = countBy(R.filter(r => r.barrier_type && r.polling_units), r => r.polling_units.lga + '||' + r.polling_units.state + '||' + r.barrier_type);
  const patterns = Object.entries(grp).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => {
    const [lga, state, b] = k.split('||');
    return `<div class="signal"><div class="tag">PATTERN CHECK · RULE-BASED</div>${n} reports in ${esc(lga)}, ${esc(state)} mention “${esc(pretty(b).toLowerCase())}”. This may indicate a recurring concern. Review the individual reports before drawing conclusions.</div>`;
  }).join('');

  const list = rows => rows.length ? rows.map(([p, n]) => `<a class="row" href="#/units/${p.id}"><span><b>${esc(p.name)}</b><br><span class="muted small mono">${esc(p.code)} · ${esc(p.lga)}, ${esc(p.state)}</span></span><span class="badge b-blue">${n} report${n > 1 ? 's' : ''}</span></a>`).join('') : '<div class="empty">None</div>';

  view(`
  <div class="page-head"><h1>Analytics &amp; Insights</h1><span class="muted small">Counts from live data · ${total} report${total === 1 ? '' : 's'}</span></div>
  ${total < 30 ? '<div class="note warn" style="margin-bottom:14px">Small sample. Treat every figure as a count, not a trend. Nothing here shows that any area is or is not accessible.</div>' : ''}
  <div class="grid stats">
    <div class="card stat warn"><div class="l">Awaiting review</div><div class="n">${waiting.length}</div><div class="muted small">${oldest != null ? 'oldest waiting ' + fmtHours(oldest) : 'nothing waiting'}</div></div>
    <div class="card stat blue"><div class="l">Typical time to first review</div><div class="n" style="font-size:22px">${fmtHours(median(times))}</div><div class="muted small">median of ${times.length}</div></div>
    <div class="card stat ok"><div class="l">Cases with follow-up evidence</div><div class="n">${fu.size}<span class="muted" style="font-size:15px"> / ${C.length}</span></div></div>
    <div class="card stat purple"><div class="l">Polling units with no data</div><div class="n">${nNone}<span class="muted" style="font-size:15px"> / ${pus.data.length}</span></div></div>
  </div>
  <div class="grid cols-2">
    <div class="card"><h2>Reports per week</h2><div class="bars">${bars}</div></div>
    <div class="card"><h2>Barrier types</h2>${hbars(byBarrier)}</div>
    <div class="card"><h2>Where reports come from</h2><h3 class="muted small" style="margin-bottom:2px">By state</h3>${hbars(byState)}<h3 class="muted small" style="margin:10px 0 2px">By LGA</h3>${hbars(byLga.slice(0, 5))}<div class="muted small">This shows where reports come from, not how accessible an area is.</div></div>
    <div class="card"><h2>What we know</h2>
      ${hbars([['Assessed', nAssessed], ['Partially assessed', nPartial], ['No data', nNone]])}
      <div class="muted small" style="margin-top:6px">${oTotal ? `${oc.verified || 0} of ${oTotal} recorded observations are human-reviewed.` : 'No observations yet.'}</div>
      <h3 style="margin:14px 0 4px">Reports but no accessibility data</h3><div class="list">${list(gaps.map(p => [p, repByPU[p.id]]))}</div></div>
    <div class="card" style="grid-column:1/-1"><h2>Pattern checks</h2>
      <div class="note">Rule-based, not AI. Needs 3 or more reports with the same barrier in one LGA. It never declares an area inaccessible.</div>
      ${patterns || '<div class="empty">No pattern detected yet</div>'}</div>
  </div>`);
}
