# Deploying A-Zee

| Folder | What is in it | Where it goes |
|---|---|---|
| `Frontend/` | The Next.js web app: screens **and** its `/api` routes | Vercel |
| `Backend/database/migrations/` | SQL for the web app's database | Supabase |
| `Backend/pipeline-api/` | Python retrieval service (optional) | A container host |
| `MobileApp/` | Expo app for iOS and Android | EAS |

The web app's API routes stay inside `Frontend/` so that sign-in cookies and same-origin checks keep working.
Other folders at the repository root are not part of any deployment.

## 1. Supabase

1. Create a project.
2. **Turn off the Data API** (Project Settings > Data API). The migrations do not enable row level security, so with the
   Data API on, anyone holding the project's anon key may be able to read and write the tables. The app connects to
   PostgreSQL directly and does not use that API.
3. Copy the **Session pooler** connection string (port 5432). The price monitor uses a session lock, which the
   transaction pooler (6543) does not keep.
4. Download the database CA certificate (Project Settings > Database > SSL).
5. Create the tables from your PC, in PowerShell:

```powershell
cd Frontend
$env:DATABASE_URL = "<session pooler string, without any ?sslmode= part>"
$env:POSTGRES_SSL = "true"
$env:POSTGRES_CA = Get-Content -Raw "<path to the downloaded .crt>"
npm run db:migrate
```

This creates an empty database. It does not copy the data in your local one.

## 2. Vercel

1. Import the Git repository and set **Root Directory** to `Frontend`.
2. Add the variables from `Frontend/.env.example`. At minimum: `APP_ORIGIN` (your exact `https://` address, no trailing
   slash), `DATABASE_URL`, `POSTGRES_SSL=true`, `POSTGRES_CA` (the certificate text), plus the keys for the features you use.
3. Deploy.

Each serverless instance opens up to 10 database connections (`Frontend/lib/admin/db.ts`), and the session pooler has a
limit. Watch the connection count as traffic grows.

### What does not work on Vercel as the code stands

| Feature | Why |
|---|---|
| Uploads over about 4.5 MB | Vercel limits the request body. The app allows documents to 8 MB, photos to 10 MB and video to 50 MB. |
| AI Code Agent | It reads and writes repositories on the server's own disk. |
| Price-alert monitor | It needs a scheduler to `POST /api/internal/monitor-tick` with the `x-worker-secret` header. See `Frontend/ecosystem.config.cjs`. |
| Local Ollama models | There is no Ollama server on Vercel. |

Long AI answers are also subject to your Vercel plan's function time limit. Test them after deploying.

## 3. Cloudflare

Use Cloudflare for your domain's DNS and point it at Vercel as Vercel's domain screen instructs. Start with the record
set to "DNS only". The web app is not set up to run on Cloudflare Workers.

## 4. pipeline-api (optional)

The web app works without it. To use it, build `Backend/pipeline-api/Dockerfile` on a container host with enough memory
for the spaCy `en_core_web_lg` model. Give it its own database (the `vector` extension is required; a second Supabase
project works, with a `postgresql+asyncpg://` address). Set its variables from `.env.example` there, then set
`PIPELINE_API_URL` and `PIPELINE_API_TOKEN` in Vercel.

## 5. MobileApp

In `MobileApp/eas.json`, replace the placeholder `EXPO_PUBLIC_API_URL` in the `staging` and `production` profiles with your
web address, then run `eas build` from inside `MobileApp/`.

## Running locally

| Task | Where | Command |
|---|---|---|
| Web app | `Frontend/` | `npm run dev` or `npm run dev:lan` |
| Tests | `Frontend/` | `npm run typecheck`, then `npm test` |
| Mobile | `MobileApp/` | `npx expo start --dev-client` |
| pipeline-api | `Backend/pipeline-api/` | `docker compose up` |
