// Fetches a WhatsApp media file (photo, voice note, video) so the dashboard can preview it. Staff only.
// Secret needed: WHATSAPP_TOKEN. Note: WhatsApp deletes media after about 30 days.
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

    const { media_id } = await req.json();
    if (!media_id) return json({ error: 'media_id required' }, 400);
    // only serve media that belongs to a stored message
    const { data: known } = await admin.from('wa_messages').select('id').eq('media_id', media_id).limit(1);
    if (!known?.length) return json({ error: 'Unknown media' }, 404);

    const token = Deno.env.get('WHATSAPP_TOKEN');
    if (!token) return json({ error: 'WhatsApp is not configured on the server' }, 500);
    const meta = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(media_id)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!meta.ok) return json({ error: 'Media not found. It may have expired.' }, 404);
    const { url: fileUrl } = await meta.json();
    const file = await fetch(fileUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (!file.ok || !file.body) return json({ error: 'Could not download the media' }, 502);

    // octet-stream so the browser client receives it as a Blob
    return new Response(file.body, { headers: { ...cors, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=300' } });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
