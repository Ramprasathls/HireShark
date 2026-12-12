# HireShark
AI-assisted resume analysis and job matching. Upload a résumé, let Gemini extract structured data, tune your preferences, and pull live roles from Adzuna (with free Remotive/Arbeitnow fallbacks) to see the best-fit opportunities.

## Try it live
**Live demo: [hireshark.vercel.app](https://hireshark.vercel.app)**

---

## Tech Stack
- **Frontend:** Vite, React 18, TypeScript, Tailwind CSS, shadcn/ui
- **State/Data:** React Context (resume & preferences), TanStack Query for future data hooks
- **AI & APIs:** Google Gemini via `@google/genai` (server-side), Adzuna / Remotive / Arbeitnow job APIs
- **Hosting:** Vercel (static site + serverless functions)
- **Tooling:** ESLint, Vitest, Mermaid diagrams, GitHub Actions CI

---

## Key Flows
1. **Upload** – Users drag/drop PDF/DOC/DOCX; files stored in `ResumeContext`.
2. **Review** – Gemini prompt extracts personal info, experience, education, and skills for in-app editing.
3. **Preferences** – Users select AI-suggested roles or a custom role, job type, and salary bands.
4. **Matches** – Preferences + parsed resume trigger Adzuna searches; results are sortable and include detail modals.

Supporting resources:
- `docs/` – architecture & sequence Mermaid diagrams (render via `npm run diagram:build`).
- `prompts/prompts.md` – complete text of every LLM prompt.
- `prompts/data_connectors_and_models.md` – model IDs, API endpoints, and auth notes.

---

## Getting Started
```sh
cd hire-shark
npm install
cp .env.example .env    # add GEMINI_API_KEY (and optionally Adzuna keys)
npm run dev             # http://localhost:8080 — the /api routes run locally too
```

### Environment variables (server-side only)
| Name | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Google AI Studio key. Used only by `/api/gemini`; never sent to the browser. |
| `GEMINI_MODEL` | No | Defaults to `gemini-3.5-flash-lite`. |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | No | Free key from developer.adzuna.com. Without it, search falls back to Remotive and Arbeitnow (no key needed). |
| `ADZUNA_COUNTRY` | No | Defaults to `us`. |
| `RATE_LIMIT_PER_10_MIN` | No | Requests per visitor IP per 10 minutes for each API route (default 40). |

> Don't add a `VITE_` prefix to these. Vite inlines `VITE_*` variables into the public bundle.

## Architecture
```
Browser (Vite + React)                 Vercel serverless functions
  Upload / Review / Preferences  ──►  POST /api/gemini   (parseResume · suggestRoles · extractSkills)
  Matches                         ──►  GET  /api/jobs     (Adzuna → Remotive → Arbeitnow fallback)
  Skill matching (skip-gram / TF-IDF cosine) runs in the browser
```
- Prompts live on the server, so `/api/gemini` only runs HireShark's three tasks. It can't be used as an open Gemini proxy.
- Job skills for all listings are pulled out in **one** batched Gemini call per search.
- `npm run dev` serves the same handlers through a small Vite middleware, so the Vercel CLI is optional.

## Deploy (Vercel)
1. Push to GitHub, then on vercel.com: **Add New → Project → import `HireShark`**.
2. Set **Root Directory** to `hire-shark`. The framework (Vite) is detected from `vercel.json`.
3. Add the environment variables above under **Settings → Environment Variables**.
4. Deploy. Every later push to `main` redeploys automatically; GitHub Actions (`.github/workflows/ci.yml`) runs type checks, tests and a build.

## Scripts
| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with local `/api` routes |
| `npm run typecheck` | Type-checks the client and the API |
| `npm test -- --run` | Vitest (client + API handler tests) |
| `npm run build` | Production build into `dist/` |

---

## Safety & Privacy
- **Resume data stays in the browser session.** Uploads live in memory (`ResumeContext`); refreshing clears them. Nothing is stored server-side.
- **LLM disclosure:** the résumé is sent through `/api/gemini` to Google Gemini for extraction and role ideas. HireShark doesn't store it; see Google's Gemini API data policies.
- **API keys** exist only as server environment variables on Vercel or in your local `.env` (gitignored).
- **Job APIs** receive only preference data (role, salary, job type), never résumé content.
- **Abuse limits:** per-IP rate limiting, a 3 MB file cap, and a file-type allowlist on `/api/gemini`.
