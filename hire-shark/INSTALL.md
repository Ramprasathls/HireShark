# HireShark Installation Guide

## 1. Prerequisites
- Node.js 20 or newer (22 LTS recommended) and npm.

## 2. Install
```sh
cd hire-shark
npm install
```

## 3. Configure keys
```sh
cp .env.example .env
```
Set `GEMINI_API_KEY` (from Google AI Studio). Adzuna keys are optional; without them, job search uses Remotive and Arbeitnow.

## 4. Run locally
```sh
npm run dev
```
Open http://localhost:8080 and go through Upload → Review → Preferences → Matches. The `/api/gemini` and `/api/jobs` routes run inside the dev server.

To run it exactly the way Vercel does, use `npx vercel dev` instead (needs `npx vercel login` and `npx vercel link` first).

## 5. Checks
```sh
npm run typecheck
npm test -- --run
npm run build
```

## 6. Troubleshooting
- **"Server is missing GEMINI_API_KEY"**: `.env` sits in `hire-shark/` and the dev server was restarted after editing it.
- **"AI request failed" / model not found**: set `GEMINI_MODEL` to a model your key can use (for example `gemini-3.8-flash`).
- **No matches**: open the dev-server terminal. `[api/jobs]` warnings show which job source failed.
