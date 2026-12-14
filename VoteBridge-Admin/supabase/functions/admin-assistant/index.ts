// "Ask VoteBridge" assistant. ADMIN ONLY, READ-ONLY.
// Secrets needed: OPENROUTER_API_KEY. Optional: ASSISTANT_MODEL (an OpenRouter model that supports tool calling).
// Data is read with the caller's own login, so row-level security still applies.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const clean = (s: unknown) => String(s ?? '').replace(/[,()%*\\]/g, ' ').trim().slice(0, 60);

const SYSTEM = `You are the VoteBridge admin assistant, inside the admin dashboard of an accessibility reporting platform for elections in Nigeria.
- You are read-only. You cannot change data, send messages or make review decisions. A human reviewer makes every official decision. Never say a barrier is confirmed or rejected on your own.
- Always use the tools to get facts. Never guess numbers or invent reports. If a tool returns nothing, say so.
- Do not reveal phone numbers or contact details.
- Link records so the admin can open them: [VB-2026-001042](#/reports/<id>), [VB-C-00001](#/cases/<id>), [Polling unit name](#/units/<id>). Only use links that start with #/ and use ids returned by tools.
- Be short and plain. Use short lists. With few reports, say these are counts, not trends, and never claim an area is accessible or inaccessible.`;

const tools = [
  { name: 'get_overview', description: 'Key counts: total reports, pending review, urgent open, verified, open cases, open assistance requests.', parameters: { type: 'object', properties: {} } },
  { name: 'search_reports', description: 'Find barrier reports. Max 10 results.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'reference code or barrier type' }, status: { type: 'string', enum: ['submitted', 'under_review', 'evidence_needed', 'verified', 'rejected', 'inconclusive', 'resolved'] }, priority: { type: 'string', enum: ['normal', 'urgent'] }, limit: { type: 'integer' } } } },
  { name: 'get_report', description: 'Full details of one report by reference code, with review decisions and AI headline.', parameters: { type: 'object', properties: { reference_code: { type: 'string' } }, required: ['reference_code'] } },
  { name: 'list_cases', description: 'Cases, optionally by status.', parameters: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'in_progress', 'resolved', 'closed'] } } } },
  { name: 'list_assistance_requests', description: 'Assistance requests (no contact details), optionally by status.', parameters: { type: 'object', properties: { status: { type: 'string' } } } },
  { name: 'search_polling_units', description: 'Find polling units by code, name, LGA or state, with their assessment status.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'whatsapp_health', description: 'Counts of WhatsApp conversations, messages with errors and failed jobs.', parameters: { type: 'object', properties: {} } }
];

// deno-lint-ignore no-explicit-any
async function runTool(db: any, name: string, a: any): Promise<unknown> {
  const count = async (t: string, fn?: (q: any) => any) => { let q = db.from(t).select('id', { count: 'exact', head: true }); if (fn) q = fn(q); const r = await q; return r.count ?? 0; };
  if (name === 'get_overview') {
    const open = ['submitted', 'under_review', 'evidence_needed'];
    return {
      total_reports: await count('barrier_reports'),
      pending_review: await count('barrier_reports', (q) => q.in('status', ['submitted', 'under_review'])),
      urgent_open: await count('barrier_reports', (q) => q.eq('priority', 'urgent').in('status', open)),
      verified: await count('barrier_reports', (q) => q.in('status', ['verified', 'resolved'])),
      open_cases: await count('barrier_cases', (q) => q.in('status', ['open', 'in_progress'])),
      open_assistance_requests: await count('assistance_requests', (q) => q.in('status', ['received', 'reviewing', 'contact_needed', 'in_progress']))
    };
  }
  if (name === 'search_reports') {
    let q = db.from('barrier_reports').select('id,reference_code,barrier_type,status,priority,created_at,polling_units(name,lga,state)').order('created_at', { ascending: false }).limit(Math.min(a.limit ?? 8, 10));
    if (a.status) q = q.eq('status', a.status);
    if (a.priority) q = q.eq('priority', a.priority);
    const t = clean(a.query); if (t) q = q.or(`reference_code.ilike.%${t}%,barrier_type.ilike.%${t}%`);
    const r = await q; return r.error ? { error: r.error.message } : r.data;
  }
  if (name === 'get_report') {
    const { data: rep } = await db.from('barrier_reports').select('id,reference_code,barrier_type,status,priority,channel,description_en,created_at,polling_units(id,name,code,lga,state)').eq('reference_code', clean(a.reference_code)).maybeSingle();
    if (!rep) return { error: 'Report not found' };
    const { data: decs } = await db.from('review_decisions').select('decision,notes,created_at').eq('report_id', rep.id).order('created_at', { ascending: false }).limit(5);
    const { data: ai } = await db.from('ai_analyses').select('findings,model_name').eq('report_id', rep.id).limit(1);
    return { report: rep, decisions: decs, ai_findings_unverified: ai?.[0]?.findings ?? null };
  }
  if (name === 'list_cases') {
    let q = db.from('barrier_cases').select('id,case_reference,status,corrective_action,opened_at,barrier_reports(reference_code,barrier_type)').order('opened_at', { ascending: false }).limit(10);
    if (a.status) q = q.eq('status', a.status);
    const r = await q; return r.error ? { error: r.error.message } : r.data;
  }
  if (name === 'list_assistance_requests') {
    let q = db.from('assistance_requests').select('id,request_type,details_en,status,created_at,polling_units(name)').order('created_at', { ascending: false }).limit(10);
    if (a.status) q = q.eq('status', a.status);
    const r = await q; return r.error ? { error: r.error.message } : r.data;
  }
  if (name === 'search_polling_units') {
    const t = clean(a.query);
    const { data: pus } = await db.from('polling_units').select('id,code,name,lga,state').or(`code.ilike.%${t}%,name.ilike.%${t}%,lga.ilike.%${t}%,state.ilike.%${t}%`).limit(8);
    const ids = (pus ?? []).map((p: { id: string }) => p.id);
    const { data: as } = ids.length ? await db.from('accessibility_assessments').select('polling_unit_id,status').in('polling_unit_id', ids) : { data: [] };
    return (pus ?? []).map((p: { id: string }) => ({ ...p, assessment_statuses: (as ?? []).filter((x: { polling_unit_id: string }) => x.polling_unit_id === p.id).map((x: { status: string }) => x.status) }));
  }
  if (name === 'whatsapp_health') {
    const err = await db.from('wa_messages').select('id', { count: 'exact', head: true }).not('error_message', 'is', null);
    const jobs = await db.from('wa_jobs').select('id', { count: 'exact', head: true }).eq('status', 'failed');
    const conv = await db.from('wa_conversations').select('id', { count: 'exact', head: true });
    return { conversations: conv.count ?? 0, messages_with_errors: err.count ?? 0, failed_jobs: jobs.count ?? 0 };
  }
  return { error: 'Unknown tool' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: 'Not signed in' }, 401);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: prof } = await admin.from('profiles').select('role').eq('id', u.user.id).maybeSingle();
    if (prof?.role !== 'admin') return json({ error: 'The assistant is for administrators only' }, 403);

    // tolerate a key pasted with spaces, quotes or a leading "Bearer "
    const key = (Deno.env.get('OPENROUTER_API_KEY') ?? '').trim().replace(/^["']+|["']+$/g, '').replace(/^Bearer\s+/i, '').trim();
    if (!key) return json({ error: 'OPENROUTER_API_KEY is not set' }, 500);
    const model = Deno.env.get('ASSISTANT_MODEL') ?? 'deepseek/deepseek-chat';

    const { messages, page } = await req.json();
    const history = (Array.isArray(messages) ? messages : []).filter((m) => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string').slice(-12).map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
    if (!history.length) return json({ error: 'Ask a question first' }, 400);

    // deno-lint-ignore no-explicit-any
    const convo: any[] = [{ role: 'system', content: SYSTEM + `\nThe admin is currently on page: ${String(page ?? '').slice(0, 80)}` }, ...history];
    for (let round = 0; round < 5; round++) {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: convo, tools: tools.map((t) => ({ type: 'function', function: t })), temperature: 0.2 })
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        const why = String(out?.error?.message ?? res.status);
        const hint = res.status === 401 ? 'OpenRouter rejected the key. Check the OPENROUTER_API_KEY secret: it should start with sk-or- and have no quotes or spaces.'
          : res.status === 402 ? 'The OpenRouter account has no credits for this model. Add credits at openrouter.ai.'
          : res.status === 404 ? 'No provider is available for the model "' + model + '" with tool support. Set the ASSISTANT_MODEL secret to another model.'
          : res.status === 429 ? 'OpenRouter is rate limiting this key. Try again in a minute.'
          : 'The AI service returned an error: ' + why;
        console.error('openrouter', res.status, why);
        return json({ error: hint }, 502);
      }
      const msg = out?.choices?.[0]?.message;
      if (!msg) return json({ error: 'The AI service returned nothing' }, 502);
      if (msg.tool_calls?.length) {
        convo.push(msg);
        for (const tc of msg.tool_calls) {
          let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch { /* ignore */ }
          const result = await runTool(userClient, tc.function.name, args);
          convo.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 6000) });
        }
        continue;
      }
      return json({ reply: String(msg.content ?? '').trim() || 'I could not work out an answer.' });
    }
    return json({ reply: 'That took too many steps. Try a more specific question.' });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
