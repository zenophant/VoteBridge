# VoteBridge admin: setup

1. **Database**: run `migration.sql` in the Supabase SQL editor (safe to re-run).
2. **Admin user**: create a user under Authentication, then run the UPDATE at the bottom of `migration.sql`.
3. **Turn on RLS**: use the commented list in Part 5 of `migration.sql`.
4. **Edge functions** (needed for reply, media preview and the AI assistant):

```
supabase login
supabase link --project-ref crgatoxxrlekgvhalagx
supabase secrets set WHATSAPP_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... OPENROUTER_API_KEY=...
supabase secrets set ASSISTANT_MODEL=<an OpenRouter model that supports tool calling>   # optional
supabase functions deploy send-whatsapp-reply
supabase functions deploy wa-media
supabase functions deploy admin-assistant
```

Reuse the same WhatsApp secret names your bot already has. Replies only work while **Take over** is active, within 24 hours of the user's last message. Every reply is signed server-side with `> Sent by VoteBridge review team`.

**Takeover expires after 1 minute without admin activity.** Your bot must skip auto-replies ONLY while `human_takeover = true AND takeover_expires_at > now()`. Once the time passes, the bot answers again, even if the flag has not been cleared yet. (`expire_takeovers()` clears stale flags; migration part 3d schedules it every minute if `pg_cron` is available.) Redeploy `send-whatsapp-reply` after this change.

Realtime: `migration.sql` adds the tables to the `supabase_realtime` publication. The green dot in the top bar shows live updates are on.

## v4 notes
- Run the new **PART 3d** at the end of `migration.sql` (takeover expiry, team roles, profile name), then redeploy `send-whatsapp-reply`.
- The dashboard is set to not be indexed: `<meta robots>`, `robots.txt`, and `_headers` (Netlify/Cloudflare Pages). Keep `robots.txt` and `_headers` in the site root when you deploy.
- Favicon files (`favicon.ico`, `favicon-32.png`, `favicon-192.png`, `apple-touch-icon.png`) are linked in `index.html`.
