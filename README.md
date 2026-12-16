# VoteBridge

**Report a polling-unit barrier in one WhatsApp chat.**

VoteBridge is a WhatsApp-first electoral accessibility platform designed to help Nigerian voters identify polling-unit accessibility information, report physical barriers, request assistance, and track submitted reports.

It makes electoral accessibility reporting easier through a familiar platform: WhatsApp. There is no separate app to install.

## Live Links

- **Live Website:** [https://votebridge-app.netlify.app/](https://votebridge-app.netlify.app/)
- **WhatsApp Bot:** [https://wa.me/2348132847932?text=Hi%20VoteBridge](https://wa.me/2348132847932?text=Hi%20VoteBridge)
- **Admin Dashboard:** [https://votebridge-admin.netlify.app/](https://votebridge-admin.netlify.app/)

## The Problem

Not every polling unit is accessible to everyone.

Voters with disabilities and people with mobility challenges may encounter barriers such as:

- Stairs without ramps.
- Missing or inaccessible entrances.
- Narrow doorways.
- Difficult movement around polling locations.
- Lack of available assistance.

Unfortunately, information about these barriers is not always easy to find or report.

VoteBridge aims to make that information easier to access and help create a clearer picture of accessibility challenges across polling units.

## Our Solution

VoteBridge provides a simple WhatsApp-based experience where users can:

- Check polling-unit accessibility information.
- Report accessibility barriers.
- Submit photos as supporting evidence.
- Send voice notes to describe challenges.
- Request assistance.
- Track submitted reports.
- Interact in their preferred supported language.

The platform also provides an administrative dashboard for reviewing and managing submitted reports.

## Key Features

### 1. WhatsApp Accessibility Assistant

Users can interact with VoteBridge directly through WhatsApp without downloading another application.

### 2. Polling-Unit Accessibility Lookup

Users can check available accessibility information about polling units.

### 3. Barrier Reporting

Users can report accessibility challenges, including:

- Stairs without ramps.
- Missing ramps.
- Narrow doors.
- Other physical accessibility barriers.

### 4. Voice and Image Support

Users can submit voice notes and photos to explain or provide evidence of accessibility challenges.

### 5. Assistance Requests

Users can request assistance when they encounter accessibility difficulties.

### 6. Report Tracking

Users can check the progress and status of submitted reports.

### 7. Multilingual Support

VoteBridge supports five languages:

- English
- Nigerian Pidgin
- Hausa
- Igbo
- Yoruba

### 8. Privacy Controls

Users can send **FORGET ME** to request deletion of their bot-related memory.

### 9. Administrative Dashboard

The dashboard provides an interface for administrators to review and manage accessibility reports.

**Dashboard:** [https://votebridge-admin.netlify.app/](https://votebridge-admin.netlify.app/)

## How It Works

1. A user opens the VoteBridge WhatsApp link.
2. The user starts a conversation with the assistant.
3. The user selects an available service, such as checking a polling unit, reporting a barrier, or requesting assistance.
4. The user provides the requested information.
5. VoteBridge processes and records the report.
6. Reports can be reviewed through the administrative dashboard.
7. Users can track their reports.

## AI-Powered Interaction

VoteBridge combines predefined conversational flows with AI-assisted language understanding.

This hybrid approach helps the assistant understand user requests while keeping important reporting processes structured.

The system also supports multilingual interactions and voice-note-based reporting.

## System Architecture

VoteBridge consists of three main interfaces and supporting services:

| Component        | Purpose                                                |
| ---------------- | ------------------------------------------------------ |
| Public Website   | Introduces VoteBridge and its services.                |
| WhatsApp Bot     | Handles user interactions and accessibility reporting. |
| Admin Dashboard  | Supports administrative review and report management.  |
| Supabase Backend | Provides database and backend functionality.           |

## Technology Stack

- **Frontend:** HTML, CSS, JavaScript
- **Backend:** Supabase
- **Database:** PostgreSQL
- **Serverless Functions:** Supabase Edge Functions
- **Messaging:** WhatsApp Cloud API
- **AI Integration:** OpenRouter and Groq
- **Media Storage:** Cloudinary
- **Hosting:** Netlify and Azure App Service

## Reporting and Verification

VoteBridge is designed to support a review process for submitted accessibility reports.

Reports may move through statuses such as:

- `unassessed`
- `reported`
- `ai_flagged`
- `verified`
- `rejected`

AI-assisted processing can help identify reports that may require attention, but human review remains important before a report is considered verified.

A submitted report should not automatically be treated as confirmed information.

## Our Mission

To make electoral accessibility information easier to access, encourage reporting of polling-unit barriers, and support a more inclusive electoral experience for everyone.

We believe every voter deserves the opportunity to participate without unnecessary physical barriers.

## Team

**Team Infinity**

- **Duke Chukwuka Nwabekee**
- **Theophilus Xavier**
