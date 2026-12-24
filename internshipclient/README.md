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
| `/app`, `/app/*` | Legacy redirect to `/dashboard` |

The `/notifications` page has **no test-email control**: it shows alert toggles, send time/timezone, and Recent alerts (visible alert types only). The backend `POST /notifications/test-email` endpoint remains available for manual/ops use.
