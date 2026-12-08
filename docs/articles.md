# Article ingestion and publication

Articles follow **SOP ARTIKEL** in the Drive folder `Website`. Every subfolder of
the articles folder (`articles.folderId`, the SOP ARTIKEL folder) is one article:
its name is the title, and it holds one Google Docs file and up to 3 `.webp`
images of at most 500 KB each. The `syncArticles` Apps Script connector
(`backend/apps-script`) exports the Docs file to Markdown and posts it to the
backend. A submission never becomes public on its own: an admin reviews it and
publishes it. Writer instructions: `docs/panduan-artikel.md`.

## Docs file format

```text
Penulis: Akbar, Budi
Kementerian: Riset dan Teknologi
Kategori: Kajian
Ringkasan: Satu atau dua kalimat untuk kartu berita.
---
## Latar Belakang

Paragraf pertama.

[gambar: foto-kegiatan.webp]

Paragraf kedua.

[gambar: grafik.webp | Grafik anggaran 2026]
```

- Lines before the first horizontal rule (`---`, a Docs horizontal line, or a line of em dashes, which Docs autocorrects `---` into) are the
  header. `Penulis` (comma separated) and `Kementerian` are required; `Kategori`,
  `Ringkasan`, `Judul` (overrides the folder name) and `Sampul` (cover file name)
  are optional. Bold or italic keys are accepted.
- Everything after the rule is the body, kept as Markdown. The only parsing is the
  header split and image markers: `[gambar: file.webp]` or
  `[gambar: file.webp | caption]` becomes `![caption](image:<driveFileId>)`. A marker
  naming a file that is not in the folder stops that article.
- Images pasted into the Docs file are dropped (Docs exports them as base64); SOP
  images are the `.webp` files next to the Docs file.
- The cover is `Sampul`, else a file named `cover.webp`, else the first image used in
  the body, else the first image in the folder.

Folders without exactly one Docs file, without the rule, without Penulis or
Kementerian, or with an unknown image marker are skipped and logged in the Apps
Script execution log; they are not sent.

## Source and identity

- The folder ID must equal `ARTICLE_FOLDER_ID` (`articles.folderId`) exactly. Other folders are rejected.
- An article is identified by `folderId + articleId`. `articleId` is the article
  folder's Drive ID, which stays the same when files inside change or the folder is renamed.
- `sourceUpdatedAt` is the newest `modifiedTime` of the folder, its Docs file and
  images, and orders updates.
- `editorEmail` is the Docs file's last modifying user, visible to admins only.
- Titles are never used as identifiers. Slugs are not implemented; articles use UUIDs.

## HTTP protocol

`POST /api/internal/sync/articles` uses `Authorization: Bearer <ingestion secret>`; the server stores only its SHA-256 in `APPS_SCRIPT_INGESTION_SECRET_SHA256`.
The body is at most `API_MAX_JSON_BYTES` (default 256 KiB). The connector splits
large sets into several requests.

```json
{
  "protocolVersion": 1,
  "folderId": "sop-artikel-folder-id",
  "articles": [
    {
      "articleId": "article-folder-id",
      "sourceUpdatedAt": "2026-12-02T03:00:00.000Z",
      "editorEmail": "penulis@its.ac.id",
      "article": {
        "schemaVersion": 1,
        "title": "Kajian Kebijakan Kampus",
        "summary": "Short teaser for lists.",
        "category": "Kajian",
        "ministry": "Riset dan Teknologi",
        "authors": ["Akbar", "Budi"],
        "coverImage": { "driveFileId": "img-a", "alt": "" },
        "images": [
          { "driveFileId": "img-a", "name": "foto-kegiatan.webp", "mimeType": "image/webp", "size": 40000 }
        ],
        "body": "## Latar Belakang\n\n![](image:img-a)\n\nParagraf."
      }
    }
  ]
}
```

Rules:

- `articles` holds 1 to `ARTICLE_SYNC_MAX_ITEMS` items (default 20).
- `articleId`: 1–512 characters of `A–Z a–z 0–9 _ -`.
- `sourceUpdatedAt`: ISO 8601 with `Z` or an offset.
- `editorEmail` is optional, at most 320 characters, and visible to admins only.
- `article.schemaVersion` must be `1`. `title` (1–300) and `body`
  (1–`ARTICLE_BODY_MAX_CHARS`, default 50000) are required. `summary`
  (up to `ARTICLE_SUMMARY_MAX_CHARS`, default 1000), `category` (100) and
  `ministry` (200) default to empty strings. `authors` holds up to 30 names of
  at most 200 characters.
- `images`: up to `ARTICLE_IMAGE_MAX_COUNT` (default 3) entries
  `{ driveFileId, name, mimeType?, size }`; `name` ends in `.webp`, `mimeType` (when
  sent) is `image/webp`, `size` is 1–`ARTICLE_IMAGE_MAX_BYTES` (default 512000 = 500 KB); IDs are unique.
- `coverImage` is `null` or `{ "driveFileId": "...", "alt": "..." }`; when images are
  present it must be one of them. Every `![...](image:<id>)` in `body` must name one of `images`.
- `body` is Markdown. The frontend renders it without raw HTML.
- Unknown fields are rejected.

A malformed envelope, a wrong `protocolVersion`, an unregistered folder or an item
count outside the limit returns 422 and changes nothing. Items are then
processed one by one, each in its own transaction. Response `data` is
`{ receivedAt, results: [{ index, articleId, outcome, reason? }] }`.

## Ordering and outcomes

| Incoming `sourceUpdatedAt` vs stored | Content | Outcome |
|---|---|---|
| No stored article | any | `applied` |
| Newer | different | `applied` |
| Newer | same | `unchanged` (watermark advances) |
| Equal | same | `unchanged` (safe retry) |
| Equal | different | `conflict` (stored state kept) |
| Older | any | `stale` |
| Item fails validation | — | `invalid` with `reason` |

## Three versions per article

| Version | Meaning |
|---|---|
| `source` | Latest content received from the article folder. |
| `draft` | Content under review. Starts equal to `source`; admins may edit it. Has a `revision` number. |
| `published` | Copy of the draft taken at publish time. Only this version is public. |

When a newer source version arrives:

- `published` never changes.
- If no admin has edited the draft, the draft follows the source and its revision increases.
- If an admin has edited the draft, the draft is kept and `sourceUpdatePending` becomes `true`.

`hasUnpublishedChanges` is `true` when the draft differs from the published copy
(or nothing is published yet). Records are never deleted.

## Public API

- `GET /api/articles` lists published articles, newest first publication first.
  `limit` defaults to `ARTICLE_PAGE_DEFAULT_LIMIT` (20) and is at most
  `ARTICLE_PAGE_MAX_LIMIT` (100); `offset` is 0–10000. Other parameters return 400.
  Items omit `body`.
- `GET /api/articles/{id}` returns one published article with `body`, or 404.

Public fields: `id`, `title`, `summary`, `category`, `ministry`, `authors`,
`coverImage` (`driveFileId`, `alt`), `images` (`driveFileId`, `url`), `publishedAt`
(first publication) and `updatedAt` (latest publication). In the public `body`,
`image:<id>` references are rewritten to Drive thumbnail URLs
(`https://drive.google.com/thumbnail?id=<id>&sz=w1600`); drafts keep the references.
Image public access is not verified by the backend: the Website folder is link-shared.

## Admin API

All admin routes require an admin session. Mutations also require the exact
Origin and the session CSRF token, and write an audit record with the actor.

- `GET /api/admin/articles` lists all articles, newest change first. `published=true|false`
  filters the review queue. Items show draft title, flags and revision.
- `GET /api/admin/articles/{id}` returns `source`, `draft`, `published`,
  `editorEmail`, flags and the latest sync log entry.
- `PATCH /api/admin/articles/{id}` edits the draft:
  `{ "revision": 3, "title": "...", "body": "..." }` with any of the article
  fields. `{ "revision": 3, "resetToSource": true }` replaces the draft with the
  source and clears the edit marker and `sourceUpdatePending`. Audit: `article.edited` or `article.reset`.
- `POST /api/admin/articles/{id}/publish` with `{ "revision": 3 }` copies the draft
  to `published`. Audit: `article.published`.
- `POST /api/admin/articles/{id}/unpublish` with `{}` hides the article. The
  published copy is kept for history. Audit: `article.unpublished`.
- `GET /api/admin/sync-logs?source=articles` reads article sync logs. `articleId` filters by article.

PATCH and publish fail with `409 ARTICLE_CHANGED` when `revision` is not the
current draft revision. This guarantees that the admin publishes exactly the
draft they reviewed, even if a source update or another admin changed it meanwhile.

## Tests and verification

Unit tests cover envelope and item validation, template defaults, SOP image limits and body/cover image references, configurable limits and canonical fingerprints. Replica-set integration tests cover setup guard, unpublished ingestion, ordering, retries, conflicts, draft follow/flag behaviour, published copy isolation, concurrent first inserts, HTTP authentication and logging, review queue, revision conflicts, edit/reset/publish/unpublish, audit and both roles, configurable pagination and per-source sync logs. Newman workflow `Articles.postman_collection.json` runs in `pnpm test:http` and against the Docker database.

Last verified on 2026-11-16 on branch `dev_be`: `pnpm test`, `pnpm test:integration`, `pnpm test:http`, `pnpm api:check`, `pnpm lint`, `pnpm typecheck` and `pnpm build` passed, plus the Docker MongoDB 8.0 end-to-end run. No live Google Calendar or Apps Script was used. Apps Script tests (`tests/apps-script.test.ts`) cover the Docs export parsing with fake Google services.

## Setup

Set `articles.folderId` (the SOP ARTIKEL folder), then run `pnpm articles:setup`. The
command validates the configuration, removes the old Google Form identity indexes
if present, and creates the indexes. Article requests return
`503 ARTICLES_NOT_INITIALIZED` until setup has run, and
`503 ARTICLES_NOT_CONFIGURED` while the folder ID is missing.
