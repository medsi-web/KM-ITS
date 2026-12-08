# Production deployment checklist

Everything that runs locally today and must change for a real server. Nothing here
is deployed yet; work through it once the remaining feature work is merged into
`main`.

## 1. Decide the hosting shape

The app is one Next.js process (`frontend/`, with the server-only `backend/`
package) plus MongoDB. MongoDB must be a replica set (transactions).

| Option | App | Database | Notes |
|---|---|---|---|
| **A. VPS with Docker** | Next.js `standalone` build in a container | MongoDB 8.0 container (replica set + auth + keyfile) | Full control, cheapest at scale. Needs a Dockerfile, reverse proxy (Caddy or Nginx) with HTTPS, and backups. |
| **B. Managed** | Vercel (or similar Node host) | MongoDB Atlas (replica set by default) | Least operations. Atlas free tier is enough to start. No Dockerfile. |

Decisions needed before starting: which option, the domain (e.g. a subdomain from
ITS or BEM ITS), and who owns the server/Atlas account across cabinets.

## 2. Code and build changes

| Item | Option A | Option B |
|---|---|---|
| `frontend/next.config.ts` | add `output: "standalone"` | none |
| Dockerfile | add one: `node:24`, `corepack enable` (pnpm 12.11.2), `pnpm install --frozen-lockfile`, `pnpm build`, copy `.next/standalone`, `.next/static`, `public` | none |
| `compose.yaml` | add an `app` service and a production Mongo service (auth, keyfile, no published port) or a separate `compose.prod.yaml` | none |
| Start command | `node server.js` (standalone) behind the proxy | host default (`pnpm build`, `pnpm start`) |

Node 24 or newer and pnpm 12.11.2 are required (`package.json` `engines`/`packageManager`).

## 3. Configuration (non-secret)

Create the server's config file from `kmits.config.json` (or set the same values as
environment variables, which override the file). Do not commit it while the Drive
folders are link-shared: their IDs grant read access.

| Key | Production value |
|---|---|
| `app.origin` | `https://<domain>` (exact; login and admin mutations require it; HTTPS enables `__Host-` cookies) |
| `database.name` | e.g. `kmits` |
| `auth.bootstrapSuperAdminUsername` | `adminbem` (or the organization account) |
| `archive.sources` | `[{"streamId":"knowledge","folderId":"<KUMPULAN KNOWLEDGE>"}]` — keep the same `streamId` as local only if the same database is reused |
| `archive.ministries` | the 11 ministries, names exactly as in the LIST KNOWLEDGE `Kementrian` dropdown |
| `archive.driveServiceAccountEmail` | `kmits-drive-reader@kmits-backend-p6emhy.iam.gserviceaccount.com` |
| `timeline.calendarId` | the KM ITS Timeline calendar ID |
| `articles.folderId` | the SOP ARTIKEL folder ID |

Point the app at the file with `KMITS_CONFIG_PATH=/path/to/kmits.config.production.json`
(or place it next to the app as `kmits.config.local.json`).

## 4. Secrets (environment or the host's secret store)

| Variable | Production action |
|---|---|
| `MONGODB_URI` | New URI with a dedicated database user and password (Atlas, or the auth-enabled replica set). Never the local `directConnection` URI. |
| `APPS_SCRIPT_INGESTION_SECRET_SHA256` | Generate a **new** secret with `pnpm integration:secret`; put the hash here and the plaintext in the Apps Script property `KMITS_INGESTION_SECRET`. Do not reuse the local test secret. |
| `DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY` | Create a new key for `kmits-drive-reader` (`gcloud iam service-accounts keys create`), delete the local test key afterwards. |
| `DRIVE_PUBLIC_API_KEY` | Restrict the key to the Drive API **and** the server's outbound IP (Google Cloud console → Credentials). On Vercel, IP restriction is not possible; keep the API restriction. |
| `BOOTSTRAP_SUPER_ADMIN_PASSWORD_HASH` | Only for the first run: `pnpm auth:hash`, then remove it after `pnpm auth:bootstrap`. |

Never use `NEXT_PUBLIC_` for any of these.

## 5. Database setup on the new database

Run once from a machine that can reach the production database, with the
production config and secrets loaded:

```
pnpm auth:setup
pnpm auth:bootstrap        # then remove the hash from the environment
pnpm archives:setup        # also creates knowledge-group indexes
pnpm timeline:setup
pnpm articles:setup
```

Option A also needs: replica set initiated, authentication enabled with a keyfile,
port not exposed to the internet, and a scheduled `mongodump` backup kept off the
server. Atlas (Option B) provides backups.

## 6. Google side

| Item | Action |
|---|---|
| Apps Script `KMITS_BACKEND_URL` | `https://<domain>` instead of the trycloudflare tunnel URL |
| Apps Script `KMITS_INGESTION_SECRET` | the new production secret (section 4) |
| Apps Script | run `checkSetup`, then `installTriggers` once (triggers run as the account that installs them) |
| Drive `Website` folder | share with the service account as Viewer; keep general access at Viewer, never Editor |
| LIST KNOWLEDGE sheet | `Kementrian` column as a dropdown of the 11 names in `archive.ministries` |
| Google Cloud project `kmits-backend-p6emhy` | add a second owner for handover; review the API key restriction |

## 7. Verify after going live

1. `GET https://<domain>/api/ready` returns `ready`.
2. Login at `/login` with the super admin, change the password if temporary, open `/admin/knowledge`.
3. Create the knowledge groups (one per ministry).
4. Add one test row in LIST KNOWLEDGE and one test article folder; run `syncAll`; check
   `/knowledge`, the PDF "open" button (302 to Drive), the admin article queue, publish,
   and `/news` with images.
5. Check `GET /api/admin/sync-logs?source=archives|events|articles` for `invalid` outcomes.
6. Remove the local tunnel URL everywhere; set up an uptime check on `/api/ready`.

## 8. What stays local

`kmits.config.local.json`, `frontend/.env.local`, `backend/apps-script/script-properties.local.json`
and `backend/apps-script/.clasp.json` are developer files (git-ignored). The local Docker
database holds test data only and is not migrated.
