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

## v5 notes
- **Deploy the AI functions.** "Failed to send a request to the Edge Function" means the function is not deployed yet:
```
supabase functions deploy admin-assistant      # the floating "Ask VoteBridge" assistant
supabase functions deploy analyze-evidence     # the "Run AI analysis" button on reports and the Evidence page
```
Both use the `OPENROUTER_API_KEY` secret you already set. `analyze-evidence` optionally reads `VISION_MODEL` and `VISION_FALLBACK_MODEL`.
- **Import CSV** (admin only) is on the Polling Units page: polling units, or accessibility observations for units that already exist. Download the template inside the dialog.
- **LIVE label + auto refresh**: pages refresh themselves every 5 seconds (paused while a dialog is open or the tab is hidden). The top bar shows LIVE, or OFFLINE if the server cannot be reached. No SQL change needed.

## v5.1: AI photo analysis runs by itself
1. `supabase secrets set ANALYZE_WEBHOOK_SECRET=<long random text>`
2. `supabase functions deploy analyze-evidence --no-verify-jwt` (the function checks the secret or the signed-in reviewer itself)
3. Put the same secret into `auto_analysis.sql` and run it. From then on every new image row in `evidence` is analysed within seconds.
Photos that were missed are analysed once when a reviewer opens the report. The Run buttons stay for re-checks.

## v5.4: sign in and password reset
- The login page now has Forgot password, show/hide password, a Caps Lock warning and clear error messages.
- For the reset email to bring people back here, add your dashboard address (the Netlify URL) in Supabase: Authentication > URL Configuration, as the **Site URL** and under **Redirect URLs**. Without it the link opens the wrong page.
- Supabase's built-in email sender only allows a few emails per hour. For real use, set your own SMTP under Authentication > Emails > SMTP Settings.
- Accounts stay admin-created. There is no sign-up on purpose.

## v5.5: password reset with a code (OTP)
The reset flow now asks for a code from the email instead of a link, so it works even when the link would open in the wrong browser.
1. Supabase > Authentication > Emails > Templates > **Reset Password**. Put `{{ .Token }}` in the message, for example:
```
<h2>Reset your VoteBridge password</h2>
<p>Your verification code is:</p>
<h1 style="letter-spacing:6px">{{ .Token }}</h1>
<p>It expires soon. If you did not ask for this, ignore this email.</p>
```
2. The code length (6 by default) and how long it stays valid are under Authentication > Sign In / Providers > Email. The page accepts 6 to 10 digits.
3. The Redirect URL setting from v5.4 is no longer needed for this flow.
