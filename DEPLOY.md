# Deploying A-Zee

| Folder | What is in it | Where it goes |
|---|---|---|
| `Frontend/` | The Next.js web app: screens **and** its `/api` routes | Cloudflare (Containers) |
| `Backend/database/migrations/` | SQL for the web app's database | Supabase |
| `Backend/pipeline-api/` | Python retrieval service (optional) | A container host |
| `MobileApp/` | Expo app for iOS and Android | EAS |

The web app's API routes stay inside `Frontend/` so that sign-in cookies and same-origin checks keep working.
Other folders at the repository root are not part of any deployment.

## How the web app runs on Cloudflare

The app uses native code (`sharp`, `c2pa-node`), which ordinary Cloudflare Workers cannot run. So the app runs as it is, in a
Docker container (`Frontend/Dockerfile`), and a small Worker (`Frontend/cloudflare/worker.js`) in front of it starts the
container on demand and forwards every request. Configuration is in `Frontend/wrangler.jsonc`.

- **One container instance** (`basic`: 1 GiB memory), so in-memory state behaves as on a single server.
- It **sleeps after 30 minutes without traffic**. The first request after that waits while it starts (about 30 seconds in a
  test on a PC; the Worker waits up to 2 minutes). If that is too slow, or pages feel sluggish, change `instance: "basic"`
  in `cloudflare/worker.js` to `"standard-1"` (twice the CPU, 4 GiB memory, higher cost).
- The Worker overwrites `X-Forwarded-For` with the visitor's real address, which the app's rate limits rely on.
- Every Worker variable and secret is passed to the app as an environment variable.
- Needs the **Workers Paid plan** ($5/month, plus usage for the container).

## 1. Supabase

1. Create a project.
2. **Turn off the Data API** (Project Settings > Data API). The migrations do not enable row level security, so with the
   Data API on, anyone holding the project's anon key may be able to read and write the tables. The app connects to
   PostgreSQL directly and does not use that API.
3. Copy the **Session pooler** connection string (port 5432). The price monitor uses a session lock, which the
   transaction pooler (6543) does not keep. The pooler also works over IPv4.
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

## 2. Cloudflare

You need: a Cloudflare account on the Workers Paid plan, **Docker running** on your PC, and **Node 22.19 or newer**
(`node --version`).

1. Sign in once: `npx wrangler@4.176.2 login`
2. Deploy: from `Frontend/`, run `npm run deploy:cloudflare`. This builds the image on your PC, uploads it and creates the
   Worker (named `az-ai-web`). **Docker needs free CPU for this**: on a PC running many containers the build was
   still unfinished after an hour. Quit Docker's other containers first (`docker ps` lists them). The app compile
   alone takes about 2 minutes on an idle machine.
3. Add your settings as secrets. Copy `Frontend/.env.example`, keep only the names you use, fill in values, and save it as
   `Frontend/cloudflare-secrets.json` in this shape (this file is git-ignored; never commit it):

```json
{
  "APP_ORIGIN": "https://your-domain.example",
  "DATABASE_URL": "postgresql://...",
  "POSTGRES_SSL": "true",
  "POSTGRES_CA": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n"
}
```

   then run `npx wrangler@4.176.2 secret bulk cloudflare-secrets.json`.
   `APP_ORIGIN` must be exactly the address people use, with `https://` and no trailing slash. Each value can be at most
   5 KB, and a Worker can hold 128 of them.
4. Attach your domain: Cloudflare dashboard > Workers & Pages > `az-ai-web` > Settings > Domains & Routes.
5. Open the site. The container reads secrets when it starts, so after changing any secret, deploy again or wait for the
   container to sleep.

Use `npx wrangler@4.176.2 tail` to watch logs.

### What does not work on Cloudflare as the code stands

| Feature | Why |
|---|---|
| AI Code Agent | It reads and writes repositories on the server's disk, which is erased whenever the container sleeps. |
| Local Ollama models | There is no Ollama server there. |
| Price-alert monitor | Off by default. Enable the cron line in `wrangler.jsonc` to check every 2 minutes, which keeps the container awake and costs more. |
| Uploads over 100 MB | Cloudflare's limit. The app's own limits (50 MB video) are below it. |

Tested on a PC (the image, the Worker's forwarding code, headers, redirects, `sharp` and `c2pa-node`, and a database
connection from inside the container). Not confirmed on a live Cloudflare deployment: that the container can reach Supabase. The Worker allows outbound internet
(`enableInternet: true`), but Cloudflare's docs do not spell out outbound database connections. After deploying, open
`/api/me/access`; a JSON answer means the database connection works.

## 3. pipeline-api (optional)

The web app works without it. To use it, build `Backend/pipeline-api/Dockerfile` on a container host with enough memory
for the spaCy `en_core_web_lg` model. Give it its own database (the `vector` extension is required; a second Supabase
project works, with a `postgresql+asyncpg://` address). Set its variables from `.env.example` there, then add
`PIPELINE_API_URL` and `PIPELINE_API_TOKEN` to the Cloudflare secrets.

## 4. MobileApp

In `MobileApp/eas.json`, replace the placeholder `EXPO_PUBLIC_API_URL` in the `staging` and `production` profiles with your
web address, then run `eas build` from inside `MobileApp/`.

### In-app subscriptions (RevenueCat)

The mobile app sells **A-Zee Pro** through RevenueCat (entitlement `azee_pro`; products `monthly`, `yearly`, `lifetime`).
A purchase reaches the server through a webhook, which moves the account to one plan.

1. RevenueCat dashboard: create the entitlement `azee_pro`, attach the three products, and put them in the **default offering** (packages Monthly, Annual, Lifetime). Design a paywall for that offering (Paywalls) and turn on Customer Center.
2. Webhook: Integrations > Webhooks. URL `https://<your domain>/api/webhooks/revenuecat`. Set the **Authorization header** to a random string of 32+ characters and save the same string as the Worker secret `REVENUECAT_WEBHOOK_SECRET`.
3. Optional: `REVENUECAT_PLAN_ID` picks which plan a purchase grants (default `plus`).
4. `eas.json` carries the **Test Store** key for development and preview builds. A production build needs the real key from RevenueCat (`appl_...` for iOS) in `EXPO_PUBLIC_REVENUECAT_API_KEY`: a Test Store key must not ship to the stores.
5. The native module is new, so make a new development build (`eas build --profile development-ios`) before testing on the phone.

## Running locally

| Task | Where | Command |
|---|---|---|
| Web app | `Frontend/` | `npm run dev` or `npm run dev:lan` |
| Tests | `Frontend/` | `npm run typecheck`, then `npm test` |
| Mobile | `MobileApp/` | `npx expo start --dev-client` |
| pipeline-api | `Backend/pipeline-api/` | `docker compose up` |