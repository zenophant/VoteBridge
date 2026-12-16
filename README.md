# VoteBridge

**Report a polling-unit barrier in one WhatsApp chat.**

VoteBridge helps Nigerian voters check whether a polling unit is accessible, report barriers such as stairs, missing ramps or narrow doors, request assistance, and track each report. There is no app to install.

- **Live site:** https://votebridge-app.netlify.app
- **Try the bot:** [Chat on WhatsApp](https://wa.me/2348132847932?text=Hi%20VoteBridge)

![VoteBridge](https://votebridge-app.netlify.app/og-image.jpg)

## What you can do

| Feature | How it works |
| --- | --- |
| Check a polling unit | Send its name or code (e.g. `20/12/10/013`). Close matches are suggested if you mistype. |
| Report a barrier | Type it, send a voice note, and add photos with captions. |
| Request assistance | Ask for help on election day; the request goes to the follow-up team. |
| Track a report | Send `TRACK` followed by your reference (e.g. `TRACK VB-2026-441358`). |
| Delete bot memory | Send `FORGET ME` to delete what the bot remembers about you. |

Supported languages: **English, Nigerian Pidgin, Hausa, Igbo and Yoruba**.

Reports are reviewed before being marked verified. A person makes the final decision.

## This repository

The VoteBridge web app: a single-page site that introduces the service and shows how a conversation works.

```
.
├── index.html     # Markup, styles, script and embedded images
└── og-image.jpg   # Social sharing preview
```

### Highlights

- Animated WhatsApp demo with typing, voice-note and photo scenes
- Demo tabs for reporting, checking, tracking and local-language chats
- Responsive layout with a frosted-glass header
- Respects the reduced-motion setting
- Open Graph and Twitter card metadata

### Built with

HTML, CSS and vanilla JavaScript, with the Inter font from Google Fonts. No framework and no build step.

## Run locally

```bash
git clone https://github.com/zenophant/VoteBridge.git
cd VoteBridge
python3 -m http.server 8000
```

Then open http://localhost:8000. You can also open `index.html` directly in a browser.

## Deploy

The site is static. On Netlify, drag the folder into the dashboard or connect the repository, with no build command and the repository root as the publish directory.

## The wider system

The bot and review dashboard behind this site use:

- **WhatsApp Cloud API** for messaging
- **Supabase** (Postgres and Edge Functions) for data and server logic
- **OpenRouter and Groq** for language understanding and voice transcription
- **Cloudinary** for photo storage

## Team

Built by **Team Infinity**:

- **Duke Chukwuka Nwabekee**
- **Theophilus Xavier**
