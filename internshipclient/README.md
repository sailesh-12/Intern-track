# InternTrack frontend (`internshipclient`)

React 18 + Vite 5 + Tailwind CSS 3 + Recharts 3 + lucide-react SPA, deployed on Zoho Catalyst **Slate** at [internshipclient-hmzzpusg.onslate.in](https://internshipclient-hmzzpusg.onslate.in/). See the repository root [`README.md`](../README.md) for architecture, API, data model, email alert behaviour, security notes, and deployment steps.

## Local development

```powershell
npm install
npm run dev       # Vite dev server
npm run lint      # ESLint
npm run build     # production build to dist/
```

`VITE_API_BASE` overrides the API base (defaults to the Development `internship_api` execute URL in `src/config.js`). API calls attach the session token as `X-App-Token`; the app does not load the Catalyst Web SDK.

## Routes

| Route | Page |
| --- | --- |
| `/` | Landing |
| `/login`, `/signup` | Native email/password auth backed by `internship_api` |
| `/dashboard` | Application tracker, KPIs, charts, action lists (session required) |
| `/notifications` | Email alert preferences and the last 20 visible alert attempts (session required) |
| `/resumes` | Upload, rename, download and delete resume PDFs stored in private Stratus (session required) |
| `/ask` | Ask my applications chat over your own resumes, job descriptions, notes/interview rounds and timeline, with daily limit/usage (session required) |
| `/app`, `/app/*` | Legacy redirect to `/dashboard` |

The `/notifications` page has **no test-email control**: it shows alert toggles, send time/timezone, and Recent alerts (visible alert types only). The backend `POST /notifications/test-email` endpoint remains available for manual/ops use.

The **application form** can attach a resume (existing from `/resumes` or a new PDF upload, max 2 MB, PDF only) and save an optional **job description** (max 10,000 characters). The **application drawer** shows the job description, the linked resume label, and a **Download PDF** button backed by a 60-second signed Stratus URL (`src/lib/resumeDownload.js`). `/resumes` and resume uploads/downloads require the private Stratus bucket `internshiptracker-resumes-115443000018034` (configured by `RESUME_BUCKET` on `internship_api`).

The **Ask my applications** page (`/ask`) is a saved-chat UI over the signed-in user's own tracker records. It calls `POST /ask` with `{ question, conversationId? }` (`question` max 2,000 chars), `GET /ask/usage` for the 20-question/day IST limit and monthly token totals, and the conversation APIs (`GET /conversations`, `GET/PATCH/DELETE /conversations/:id`); the server resolves the owner from the session token. The sidebar lists saved conversations by latest activity, reopens the most recently active chat on sign-in, and supports new chat (lazily saved after the first answer), inline rename (max 80 chars) and delete with confirmation. On mobile/tablet widths the conversation list opens as a slide-in drawer from a **Chats** button, the composer and Ask button stack full-width, messages and source chips wrap without horizontal overflow, and new answers scroll the message panel rather than the whole page; desktop keeps the two-column sidebar layout. Limits of 20 conversations and 100 messages per conversation warn and block without auto-deleting. Saved messages are reloaded chronologically (the API stores strictly increasing per-message timestamps, so order does not depend on Catalyst ROWIDs); only the last 6 messages are used as follow-up context. Answers render plain text with source chips when freshly received (`sources` labels: company/document, resume label, status timeline or `Tracker records`) and a `not found` state when nothing matched; saved/live messages retain the deterministic `Sources:` footer, while source chips/model-called metadata are not persisted for reloaded messages. Asking about a company+role (e.g. "how can I prepare for the Paypal cybersecurity intern role") matches that application even with `Paypal`/`PayPal` or `cybersecurity`/`cyber security` variants and always includes its record/JD/notes/timeline/resume within the prompt cap; advice questions always call the model and may include clearly labelled `General guidance:` when records lack preparation details. Factual no-match questions still return `not found` without calling the model. If the model exhausts its output budget without answering on a non-roadmap question, the API returns `502 ASK_UPSTREAM_FAILED` (shown as an error, not `not found`); roadmap requests instead return a deterministic local weekly plan on timeout/upstream failure/empty or unusable output. When a company-only question matches multiple applications and no application is selected, the API returns a clarification asking which role and links the chosen application for follow-ups; role-only mentions (e.g. "cyber role", "AI/ML role") switch the linked application even without repeating the company name, with `cyber`/`cyber security`/`infosec` and `AI/ML`/`aiml` recognised as aliases. Roadmap prompts request a detailed weekly plan (phases/topics, a practice task or mini project each week, final interview-prep week) tailored to the role's saved JD/resume and deadline. Ask requires the four `QUICKML_*` env vars on `internship_api` (never in `catalyst-config.json` or frontend code), the Development `AskUsage`, `Conversations` and `ChatMessages` tables, and the QuickML endpoint (`max_tokens: 2000` with a concise-answer system prompt). The browser accesses no Data Store or Stratus resources directly and does not load the Catalyst Web SDK.

Saved Ask chat history is **deployed in Development** (2026-12-27): `internship_api` and this Slate app are live (`assets/Ask-DMOwPQio.js`), and the deployed API + frontend were live verified with temporary accounts that were cleaned up afterwards.
