# KM ITS Apps Script connectors

One Apps Script project reads the three Google sources and sends their changes to
the backend. Rules and storage live in the backend; the connectors only read and
forward.

| Connector | Source | Backend endpoint | Schedule | Spec |
|---|---|---|---|---|
| `syncArchive` | KUMPULAN KNOWLEDGE folder (PDF) + LIST KNOWLEDGE sheet (metadata) | `POST /api/internal/sync/archives` | every 5 minutes | [docs/archive.md](../../docs/archive.md) |
| `syncTimeline` | The shared Google Calendar | `POST /api/internal/sync/events` | every 15 minutes and on calendar change | [docs/timeline.md](../../docs/timeline.md) |
| `syncArticles` | Article folders in SOP ARTIKEL (one Google Docs + up to 3 `.webp` each) | `POST /api/internal/sync/articles` | every 15 minutes | [docs/articles.md](../../docs/articles.md) |

Files: `src/Config.js` (settings, HTTP, state), `src/Archive.js`, `src/Timeline.js`,
`src/Articles.js`, `src/Main.js` (functions you run), `appsscript.json` (scopes and
advanced services). `backend/tests/apps-script.test.ts` runs this code in Node with
fake Google services and checks every payload with the backend validators
(`pnpm test`).

## Where it runs

Apps Script projects live at <https://script.google.com> under a Google account.
You do not create them in the Google Cloud console: each project gets a hidden
default Cloud project, and the Drive and Calendar advanced services used here
work with it. A standard Cloud project is needed only for the backend's own Drive
reader (the service account and API key behind `/api/archives/{id}/open`), which is
separate from this project.

Use one account for the automation and keep it for the whole cabinet. It needs:

- **Viewer** on the KUMPULAN KNOWLEDGE folder and the LIST KNOWLEDGE sheet,
- read access to the shared calendar,
- **Viewer** on the SOP ARTIKEL folder (the article folders inside it).

Triggers run as the account that installs them. After a handover, the new
account must run `installTriggers()` again.

## Setup

1. **Backend secret.** On the server run `pnpm integration:secret`. Put the printed
   `APPS_SCRIPT_INGESTION_SECRET_SHA256` in the server environment and keep the
   plaintext secret for step 4.
2. **Backend URL.** Apps Script cannot reach `localhost`. Use the deployed HTTPS
   origin, or a tunnel (for example `cloudflared tunnel --url http://localhost:3000`)
   while testing locally.
3. **Create and push the project** with [clasp](https://github.com/google/clasp),
   signed in as the automation account. First turn on "Google Apps Script API"
   at <https://script.google.com/home/usersettings>.

   ```powershell
   cd backend/apps-script
   npx @google/clasp@3.4.0 login
   npx @google/clasp@3.4.0 create --type standalone --title "KM ITS connectors"
   npx @google/clasp@3.4.0 push
   ```

   `create` writes `.clasp.json` (ignored by Git; see `.clasp.json.example`).
   Without clasp, create a project in the editor, show `appsscript.json` under
   Project Settings, and paste the five files by hand.
4. **Script Properties** (Project Settings > Script Properties):

   | Property | Value |
   |---|---|
   | `KMITS_BACKEND_URL` | `https://<backend origin>`, no trailing path |
   | `KMITS_INGESTION_SECRET` | The plaintext secret from step 1 |
   | `KMITS_ARCHIVE_STREAMS` | `[{"streamId":"knowledge","folderId":"<KUMPULAN KNOWLEDGE>","sheetId":"<LIST KNOWLEDGE>"}]`; streamId and folderId the same as `archive.sources` |
   | `KMITS_MINISTRIES` | The same array as `archive.ministries`, e.g. `[{"ministryId":"ristek","name":"Riset dan Teknologi"}]` |
   | `KMITS_CALENDAR_ID` | Same as `timeline.calendarId` |
   | `KMITS_ARTICLES_FOLDER_ID` | Same as `articles.folderId`: the SOP ARTIKEL folder that holds one subfolder per article |
   | `KMITS_TIMELINE_LOOKBACK_DAYS` | Optional, default 365: how far back the first Calendar sync reads |
   | `KMITS_TIMELINE_BATCH_SIZE`, `KMITS_ARTICLES_BATCH_SIZE` | Optional, defaults 50 and 20; keep them at or below the backend's `syncMaxItems` |
   | `KMITS_TIMELINE_DESCRIPTION_MAX` | Optional, default 8000; keep it equal to `timeline.descriptionMaxChars` |

   Leave a connector's ID empty to turn that connector off.
5. In the editor run **`checkSetup`**. The first run asks the account to grant the
   scopes in `appsscript.json`. Every line should start with `OK`.
6. Run **`syncAll`** once and read the execution log, then run
   **`installTriggers`**.

## How each connector behaves

**Knowledge (Archive).** Each run reads the LIST KNOWLEDGE sheet (first tab; the
header row is the one with a `Nama File` cell; the `contoh` row is skipped) and lists
the KUMPULAN KNOWLEDGE folder. Columns: `Nama File`, `Penulis` (comma separated),
`Kementrian`, `Kategori`, and optional `Judul`, `Deskripsi`, `Tahun`, `ID File`. A row
matches a PDF by `ID File` (an ID or a Drive link) when filled, otherwise by file name
(case-insensitive, `.pdf` optional). `Kementrian` is matched to `KMITS_MINISTRIES` by
name or ID. The PDF's Drive ID is the document identity.

| What it finds | Observation | Website |
|---|---|---|
| A row with author and known ministry, matched to one PDF | `VALID` (with checksum and public-sharing flag) | shown if the PDF is shared publicly |
| Empty author, unknown ministry, a name matching several PDFs, or two rows for one PDF | `INVALID` with the reason (Indonesian) | hidden |
| The PDF cannot be read to compute its checksum | `UNAVAILABLE` | hidden |
| A PDF that was published before has no row any more, or was deleted | `MISSING` | hidden |
| A row whose file is not in the folder | nothing sent; logged in the execution log | — |
| The folder or sheet cannot be read | `SYNC_ERROR` (changes nothing, logged in admin sync logs) | unchanged |

Unchanged rows send nothing; each document is fully re-checked at least every 6 hours.
Replacing a PDF means uploading a new file and pointing the row to it: the old PDF
becomes MISSING and the new one is a new document. Sequences are microsecond
timestamps, so they keep increasing even if the stored state is lost.

**Timeline.** Uses Calendar incremental sync with recurring events expanded. Deleted
events are sent as cancelled. All-day events start at midnight in the calendar's
time zone. Write the organizer as a title prefix, `[Kementerian Sosial] Bakti Sosial`,
or set the shared extended property `kmitsOrganization`. If a batch fails, the sync
token is not advanced and the same changes are sent again.

**Articles.** Every subfolder of `KMITS_ARTICLES_FOLDER_ID` is one article (SOP ARTIKEL):
the folder name is the title, and it holds exactly one Google Docs file and up to 3
`.webp` images. Each run lists the folders and skips those whose files did not change.
For a changed folder the Docs file is exported to Markdown (Drive `files.export`),
the header lines before `---` (Penulis, Kementerian, Kategori, Ringkasan; optional
Judul, Sampul) are split from the body, and markers `[gambar: file.webp]` or
`[gambar: file.webp | caption]` become `![caption](image:<driveFileId>)`. The body is
otherwise sent as Markdown, unparsed. Folders that break the SOP (no or several Docs
files, no `---`, no Penulis or Kementerian, a marker for a missing image) are skipped
and logged in Executions; the backend refuses images over 500 KB or more than 3 and
reports them in the admin sync logs. If a batch fails, the folders are sent again
next run. Article format for writers: `docs/panduan-artikel.md`.

## Maintenance

| Function | Use |
|---|---|
| `checkSetup` | Re-check access after changing folders, the sheet, the calendar or the account |
| `installTriggers` / `removeTriggers` | (Re)create or delete the schedules |
| `resyncArchive` | Send every Archive document again on the next run (sequences are kept) |
| `resyncTimeline` | Full Calendar listing on the next run |
| `resyncArticles` | Export and send every article folder again on the next run |

Run history is under Executions in the editor. The backend's admin sync logs
(`GET /api/admin/sync-logs?source=archives|events|articles`) show what arrived.

Limits for a consumer Gmail account: 6 minutes per run (the connectors stop at 4.5
minutes and continue next run), 90 minutes of trigger time per day and 20,000
UrlFetch calls per day. See <https://developers.google.com/apps-script/guides/services/quotas>.
