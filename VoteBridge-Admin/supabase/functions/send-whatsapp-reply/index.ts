// Sends a WhatsApp text reply from the dashboard. Staff only.
// Secrets needed: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID (same ones your bot already uses).
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: 'Not signed in' }, 401);

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: prof } = await admin.from('profiles').select('role').eq('id', u.user.id).maybeSingle();
    if (!prof || !['reviewer', 'admin'].includes(prof.role)) return json({ error: 'Not authorised' }, 403);

    const { conversation_id, text } = await req.json();
    const typed = String(text ?? '').trim();
    const SIGNATURE = '\n\n> Sent by VoteBridge review team';
    if (!typed) return json({ error: 'Write a message first' }, 400);
    if (typed.length > 1000) return json({ error: 'Message is too long (max 1000 characters)' }, 400);

    const body = typed + SIGNATURE; // every dashboard message carries the team signature
    const { data: conv } = await admin.from('wa_conversations').select('id,wa_id,is_blocked,human_takeover,takeover_expires_at').eq('id', conversation_id).maybeSingle();
    if (!conv) return json({ error: 'Conversation not found' }, 404);
    if (conv.is_blocked) return json({ error: 'This number is blocked' }, 400);
    const active = conv.human_takeover && conv.takeover_expires_at && new Date(conv.takeover_expires_at).getTime() > Date.now();
    if (!active) return json({ error: 'The bot has taken this chat back after a minute without activity. Press Take over to reply.' }, 400);

    // WhatsApp only allows free-form replies within 24 hours of the user's last message
    const { data: last } = await admin.from('wa_messages').select('created_at').eq('conversation_id', conv.id).eq('direction', 'incoming').order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!last || Date.now() - new Date(last.created_at).getTime() > 24 * 3600e3) {
      return json({ error: 'More than 24 hours since the user last wrote. WhatsApp only allows free-form replies within 24 hours.' }, 400);
    }

    const token = Deno.env.get('WHATSAPP_TOKEN'), phoneId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
    if (!token || !phoneId) return json({ error: 'WhatsApp is not configured on the server' }, 500);

    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: conv.wa_id, type: 'text', text: { body } })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) return json({ error: 'WhatsApp refused the message: ' + (out?.error?.message ?? res.status) }, 502);

    const { data: row, error } = await admin.from('wa_messages').insert({
      conversation_id: conv.id, wa_message_id: out?.messages?.[0]?.id ?? null, direction: 'outgoing',
      message_type: 'text', content: body, delivery_status: 'sent', processing_status: 'processed', sent_by: u.user.id
    }).select().single();
    if (error) return json({ error: 'Sent, but could not save the message: ' + error.message }, 500);

    const now = new Date().toISOString();
    await admin.from('wa_conversations').update({ last_message_at: now, updated_at: now, takeover_expires_at: new Date(Date.now() + 60_000).toISOString() }).eq('id', conv.id);
    await admin.from('audit_logs').insert({ actor_id: u.user.id, action: 'INSERT', entity_type: 'wa_messages', entity_id: row.id, details: { note: 'Dashboard reply sent', chars: typed.length } });
    return json({ ok: true, message: row });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
