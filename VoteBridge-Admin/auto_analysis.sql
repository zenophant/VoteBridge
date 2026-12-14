-- Auto-run AI photo analysis the moment an image lands in public.evidence.
-- 1) Pick a long random secret and store it as an edge-function secret:
--      supabase secrets set ANALYZE_WEBHOOK_SECRET=<your-secret>
-- 2) Deploy the function WITHOUT gateway JWT check (it checks the secret / the user itself):
--      supabase functions deploy analyze-evidence --no-verify-jwt
-- 3) Replace REPLACE_WITH_YOUR_SECRET below (same value as step 1) and run this in the SQL editor.
--    If supabase_functions.http_request does not exist, create the same hook in
--    Dashboard > Database > Webhooks (table evidence, event Insert, HTTP POST to the URL below,
--    header x-webhook-secret).

DROP TRIGGER IF EXISTS evidence_auto_analysis ON public.evidence;
CREATE TRIGGER evidence_auto_analysis
  AFTER INSERT ON public.evidence
  FOR EACH ROW
  WHEN (NEW.media_type = 'image')
  EXECUTE FUNCTION supabase_functions.http_request(
    'https://crgatoxxrlekgvhalagx.supabase.co/functions/v1/analyze-evidence',
    'POST',
    '{"Content-Type":"application/json","x-webhook-secret":"REPLACE_WITH_YOUR_SECRET"}',
    '{}',
    '5000'
  );
