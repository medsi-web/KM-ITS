// Runs the Apps Script connector code (apps-script/src/*.js) in a Node vm with
// fake Google services, and checks every payload it sends with the backend's
// own validators. No Google account or network is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterEach, test } from "node:test";
import { validateObservation } from "../src/modules/archives/validation.ts";
import { validateEventBatch } from "../src/modules/events/validation.ts";
import { validateArticleBatch } from "../src/modules/articles/validation.ts";

const SOURCE = path.resolve(import.meta.dirname, "../apps-script/src");
const SECRET = "apps-script-test-secret-not-for-deployment";
const originalEnvironment = { ...process.env };
afterEach(() => { process.env = { ...originalEnvironment }; });

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown } | { throws: string };
interface DriveFile { id: string; name: string; mimeType: string; version?: string; size?: string; sha256Checksum?: string; content?: string; bytes?: Buffer; access?: string; modifiedTime?: string; lastModifyingUser?: { emailAddress: string } }

const plain = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const ok = (data: unknown) => ({ status: 200, body: { success: true, data } });

function connector(options: { properties?: Record<string, string>; folders?: Record<string, DriveFile[] | Error>; sheets?: Record<string, string[][] | Error>; docs?: Record<string, string | number>; calendar?: (options: Json) => unknown; form?: unknown; services?: Json } = {}) {
  const properties = new Map(Object.entries({
    KMITS_BACKEND_URL: "https://kmits.example", KMITS_INGESTION_SECRET: SECRET, ...options.properties,
  }));
  const requests: { url: string; body: Json; authorization: string }[] = [];
  const exports: string[] = [];
  let reply: (body: Json, url: string) => Reply = () => ok({ outcome: "applied", results: [] });
  const logs: string[] = [];
  const files = () => Object.values(options.folders ?? {}).flatMap(value => value instanceof Error ? [] : value);
  const sandbox: Json = {
    console: { log: (line: string) => logs.push(line), error: (line: string) => logs.push(line) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (key: string) => properties.get(key) ?? null,
      setProperty: (key: string, value: string) => { properties.set(key, String(value)); },
      deleteProperty: (key: string) => { properties.delete(key); },
      getKeys: () => [...properties.keys()],
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    UrlFetchApp: { fetch(url: string, init: Json) {
      const csv = /\/files\/([^/]+)\/export\?mimeType=text%2Fcsv$/.exec(url);
      if (csv) {
        const sheet = options.sheets?.[decodeURIComponent(csv[1])];
        if (sheet instanceof Error) throw sheet;
        const quote = (cell: string) => (/[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
        const text = sheet ? sheet.map(row => row.map(quote).join(",")).join("\r\n") : "";
        return { getResponseCode: () => (sheet ? 200 : 404), getContentText: () => text };
      }
      const exported = /\/files\/([^/]+)\/export\?mimeType=text%2Fmarkdown$/.exec(url);
      if (exported) {
        exports.push(decodeURIComponent(exported[1]));
        const doc = options.docs?.[decodeURIComponent(exported[1])];
        return { getResponseCode: () => (typeof doc === "string" ? 200 : doc ?? 404), getContentText: () => (typeof doc === "string" ? doc : "") };
      }
      const body = (init.payload === undefined ? {} : JSON.parse(String(init.payload))) as Json;
      requests.push({ url, body, authorization: ((init.headers ?? {}) as Json).Authorization as string });
      const answer = reply(body, url);
      if ("throws" in answer) throw new Error(answer.throws);
      return { getResponseCode: () => answer.status, getContentText: () => JSON.stringify(answer.body ?? {}) };
    } },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" }, Charset: { UTF_8: "UTF_8" },
      computeDigest(_algorithm: string, value: string | number[]) {
        const digest = createHash("sha256").update(typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value)).digest();
        return [...digest].map(byte => (byte > 127 ? byte - 256 : byte)); // Apps Script bytes are signed.
      },
      parseDate(date: string, timeZone: string, format: string) {
        assert.equal(timeZone, "Asia/Jakarta"); assert.equal(format, "yyyy-MM-dd");
        return new Date(`${date}T00:00:00+07:00`);
      },
    },
    Drive: { Files: { list(query: Json) {
      const folderId = /^'([^']+)' in parents/.exec(String(query.q))![1];
      const entry = options.folders?.[folderId];
      if (entry instanceof Error) throw entry;
      const onlyFolders = String(query.q).includes("mimeType = 'application/vnd.google-apps.folder'");
      return { files: (entry ?? []).filter(file => !onlyFolders || file.mimeType === "application/vnd.google-apps.folder")
        .map(({ id, name, mimeType, version, size, sha256Checksum, modifiedTime, lastModifyingUser }) => ({ id, name, mimeType, version, size, sha256Checksum, modifiedTime, lastModifyingUser })) };
    } } },
    DriveApp: {
      Access: { ANYONE: "ANYONE", ANYONE_WITH_LINK: "ANYONE_WITH_LINK", PRIVATE: "PRIVATE" },
      Permission: { VIEW: "VIEW", NONE: "NONE" },
      getFileById(id: string) {
        const file = files().find(item => item.id === id);
        if (!file) throw new Error("File not found");
        return {
          getBlob: () => ({ getDataAsString: () => file.content ?? "", getBytes: () => [...(file.bytes ?? Buffer.alloc(0))] }),
          getSharingAccess: () => file.access ?? "ANYONE_WITH_LINK",
          getSharingPermission: () => "VIEW",
        };
      },
    },
    Calendar: { Events: { list: (_calendarId: string, query: Json) => options.calendar!(plain(query)) } },
    ScriptApp: { getOAuthToken: () => "oauth-token" },
  };
  Object.assign(sandbox, options.services);
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of readdirSync(SOURCE).filter(name => name.endsWith(".js")).sort()) {
    vm.runInContext(readFileSync(path.join(SOURCE, file), "utf8"), sandbox, { filename: file });
  }
  const call = (name: string, ...args: unknown[]) => plain((sandbox[name] as (...a: unknown[]) => unknown)(...args));
  return { call, requests, exports, properties, logs, setReply: (next: typeof reply) => { reply = next; } };
}

// ---- Knowledge (Archive) --------------------------------------------------------

const STREAM = { streamId: "knowledge", folderId: "folderK", sheetId: "sheetK" };
const MINISTRIES = [{ ministryId: "ristek", name: "Riset dan Teknologi" }, { ministryId: "sosmas", name: "Sosial Masyarakat" }];
const ARCHIVE_PROPS = { KMITS_ARCHIVE_STREAMS: JSON.stringify([STREAM]), KMITS_MINISTRIES: JSON.stringify(MINISTRIES) };
function useArchiveSources() {
  process.env.ARCHIVE_SOURCE_CONFIG = JSON.stringify([{ streamId: STREAM.streamId, folderId: STREAM.folderId }]);
  process.env.ARCHIVE_MINISTRIES = JSON.stringify(MINISTRIES);
}
const HEADER = ["No", "Nama File", "Penulis", "Kementrian", "Kategori", "", "[merged] KUMPULAN DRIVE ADA DISINI"];
const sheetRows = (...rows: string[][]) => [HEADER, ["contoh", "kajian_kebijakan", "Akbar", "Riset dan Teknologi", ""], ...rows];
const pdfFile = (id: string, name: string, extra: Partial<DriveFile> = {}): DriveFile => ({ id, name, mimeType: "application/pdf", version: "5", size: "1000", sha256Checksum: "AB".repeat(32), ...extra });

test("knowledge connector matches sheet rows to PDFs and sends observations the backend accepts", () => {
  useArchiveSources();
  const folder = [pdfFile("pdf1", "Kajian_Kebijakan_Kampus.pdf"), pdfFile("pdf2", "laporan-2026.PDF"), { id: "img", name: "x.png", mimeType: "image/png", version: "1" }];
  const sheet = sheetRows(
    ["1", "kajian_kebijakan_kampus", "Akbar, Budi", "riset dan teknologi", "Kajian"],
    ["2", "Laporan-2026.pdf", "Cici", "Sosial Masyarakat", ""],
    ["3", "tidak-ada", "Dodi", "Riset dan Teknologi", ""],
  );
  const archive = connector({ properties: ARCHIVE_PROPS, folders: { folderK: folder }, sheets: { sheetK: sheet } });
  const [stats] = archive.call("syncArchive") as { rows: number; sent: number; skippedRows: number }[];
  assert.equal(stats.rows, 3, "the contoh row is skipped"); assert.equal(stats.sent, 2); assert.equal(stats.skippedRows, 1, "a row without a PDF is only logged");
  const [first, second] = archive.requests.map(request => validateObservation(request.body));
  assert.equal(first.metadataFileId, "pdf1", "the PDF ID is the identity");
  assert.deepEqual(plain(first.snapshot!.metadata), { schemaVersion: 1, driveFileId: "pdf1", ministryId: "ristek", title: "Kajian Kebijakan Kampus", description: "", category: "Kajian", year: null, authors: ["Akbar", "Budi"] });
  assert.equal(first.metadataDriveVersion, "5");
  assert.equal(second.snapshot!.metadata.ministryId, "sosmas"); assert.equal(second.snapshot!.metadata.title, "laporan 2026");
  assert.ok(archive.logs.some(line => /no PDF named "tidak-ada"/.test(line)));

  archive.call("syncArchive");
  assert.equal(archive.requests.length, 2, "an unchanged sheet and folder send nothing");

  sheet[2] = ["1", "kajian_kebijakan_kampus", "Akbar, Budi", "Sosial Masyarakat", "Kajian"];
  archive.setReply(() => ({ status: 503, body: { success: false, error: { code: "ARCHIVE_STORE_UNAVAILABLE" } } }));
  archive.call("syncArchive");
  archive.setReply(() => ok({ outcome: "applied" }));
  archive.call("syncArchive");
  assert.equal(archive.requests.length, 4, "a failed send is observed again on the next run");
  const [failed, retried] = archive.requests.slice(2).map(request => request.body);
  assert.equal(validateObservation(retried).snapshot!.metadata.ministryId, "sosmas", "a row edit moves the document");
  assert.ok(BigInt(retried.scanSequence as string) > BigInt(failed.scanSequence as string));

  sheet.splice(2, 1);
  archive.call("syncArchive");
  const missing = validateObservation(archive.requests[4].body);
  assert.equal(missing.observation, "MISSING"); assert.equal(missing.metadataFileId, "pdf1");
  archive.call("syncArchive");
  assert.equal(archive.requests.length, 5, "MISSING is reported once");
});

test("knowledge connector reports invalid rows, ambiguous names, private PDFs and read errors", () => {
  useArchiveSources();
  const bytes = Buffer.from("%PDF-1.7 test");
  const folder = [pdfFile("dup1", "Sama.pdf"), pdfFile("dup2", "sama.pdf"), pdfFile("p3", "Tiga.pdf"), pdfFile("p4", "Empat.pdf"),
    pdfFile("p5", "Lima.pdf", { sha256Checksum: undefined, bytes, access: "PRIVATE" }), pdfFile("p6aaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Enam.pdf")];
  const sheet = sheetRows(
    ["1", "sama", "A", "Riset dan Teknologi", ""],
    ["2", "tiga", "", "Riset dan Teknologi", ""],
    ["3", "empat", "B", "Kementerian Fiktif", ""],
    ["4", "lima", "C", "ristek", ""],
    ["5", "enam", "D", "Riset dan Teknologi", ""],
    ["6", "", "E", "Riset dan Teknologi", ""],
  );
  sheet[0].push("ID File");
  sheet[7] = ["6", "beda nama", "E", "Riset dan Teknologi", "", "", "", "https://drive.google.com/file/d/p6aaaaaaaaaaaaaaaaaaaaaaaaaaaaa/view"];
  const archive = connector({ properties: ARCHIVE_PROPS, folders: { folderK: folder }, sheets: { sheetK: sheet } });
  archive.call("syncArchive");
  const byId = Object.fromEntries(archive.requests.map(request => [request.body.metadataFileId, validateObservation(request.body)]));
  assert.equal(byId.dup1.observation, "INVALID"); assert.match(byId.dup1.diagnostics!, /lebih dari satu PDF/);
  assert.equal(byId.p3.observation, "INVALID"); assert.match(byId.p3.diagnostics!, /Penulis kosong/);
  assert.equal(byId.p4.observation, "INVALID"); assert.match(byId.p4.diagnostics!, /tidak terdaftar/);
  assert.equal(byId.p5.observation, "VALID", "the ministry may also be written as its ID");
  assert.equal(byId.p5.snapshot!.pdf.publicReadable, false);
  assert.equal(byId.p5.snapshot!.pdf.sha256, createHash("sha256").update(bytes).digest("hex"), "hashes the PDF when Drive has no checksum");
  assert.equal(byId.p6aaaaaaaaaaaaaaaaaaaaaaaaaaaaa.observation, "INVALID", "two rows (by name and by ID File) point to the same PDF");
  assert.match(byId.p6aaaaaaaaaaaaaaaaaaaaaaaaaaaaa.diagnostics!, /lebih dari satu baris/);

  const broken = connector({ properties: ARCHIVE_PROPS, folders: { folderK: [] }, sheets: { sheetK: new Error("Sheet quota exceeded") } });
  broken.call("syncArchive");
  const scan = validateObservation(broken.requests[0].body);
  assert.equal(scan.observation, "SYNC_ERROR"); assert.match(scan.diagnostics!, /quota/);

  const noHeader = connector({ properties: ARCHIVE_PROPS, folders: { folderK: [] }, sheets: { sheetK: [["random"]] } });
  noHeader.call("syncArchive");
  assert.match(String(noHeader.requests[0].body.diagnostics), /Nama File/);
});

test("the LIST KNOWLEDGE CSV parser handles quotes, commas, line breaks and a BOM", () => {
  const { call } = connector();
  assert.deepEqual(call("archiveParseCsv_", '﻿No,Nama File,Deskripsi\r\n1,"a,b","Kata ""kunci""\nbaris dua"\r\n2,,\n'),
    [["No", "Nama File", "Deskripsi"], ["1", "a,b", 'Kata "kunci"\nbaris dua'], ["2", "", ""]]);
});

test("knowledge connector stops on authentication failure and validates its configuration", () => {
  useArchiveSources();
  const archive = connector({ properties: ARCHIVE_PROPS, folders: { folderK: [pdfFile("pdf1", "a.pdf"), pdfFile("pdf2", "b.pdf")] },
    sheets: { sheetK: sheetRows(["1", "a", "A", "ristek", ""], ["2", "b", "B", "ristek", ""]) } });
  archive.setReply(() => ({ status: 401, body: { success: false, error: { code: "UNAUTHORIZED_INTEGRATION" } } }));
  const summary = archive.call("syncArchive") as { stopped: boolean }[];
  assert.equal(archive.requests.length, 1); assert.equal(summary[0].stopped, true);

  for (const [properties, message] of [
    [{ KMITS_BACKEND_URL: "" }, /KMITS_BACKEND_URL/],
    [{ KMITS_BACKEND_URL: "http://localhost:3000" }, /HTTPS/],
    [{ KMITS_INGESTION_SECRET: "short" }, /KMITS_INGESTION_SECRET/],
    [{ ...ARCHIVE_PROPS, KMITS_ARCHIVE_STREAMS: JSON.stringify([{ streamId: "x", folderId: "y" }]) }, /sheetId/],
    [{ KMITS_ARCHIVE_STREAMS: JSON.stringify([STREAM]) }, /KMITS_MINISTRIES is required/],
    [{ ...ARCHIVE_PROPS, KMITS_MINISTRIES: "[{\"ministryId\":\"x\"}]" }, /KMITS_MINISTRIES must be/],
    [{ KMITS_ARCHIVE_STREAMS: "{broken" }, /not valid JSON/],
  ] as const) {
    assert.throws(() => connector({ properties }).call("syncArchive"), message);
  }
});

// ---- Timeline -----------------------------------------------------------------

const CALENDAR = "kmits@group.calendar.google.com";
const timedEvent = { id: "evt1", status: "confirmed", updated: "2026-11-16T03:00:00.000Z", summary: "[Kementerian Sosial] Bakti Sosial", description: "Agenda\u0007", location: "ITS", start: { dateTime: "2026-11-20T09:00:00+07:00" }, end: { dateTime: "2026-11-20T11:00:00+07:00" } };
const allDayEvent = { id: "evt2_20261120", status: "tentative", updated: "2026-11-16T03:01:00.000Z", summary: "Libur", start: { date: "2026-11-20" }, end: { date: "2026-11-21" }, extendedProperties: { shared: { kmitsOrganization: "BEM ITS" } } };
const cancelledEvent = { id: "evt3", status: "cancelled", updated: "2026-11-16T03:02:00.000Z" };

test("timeline connector maps Calendar events, pages, stores the sync token and resends after a failure", () => {
  process.env.EVENT_CALENDAR_ID = CALENDAR;
  const listings: Json[] = [];
  let tokenExpired = false;
  const timeline = connector({ properties: { KMITS_CALENDAR_ID: CALENDAR }, calendar(query) {
    listings.push(query);
    if (query.syncToken === "expired" && tokenExpired) throw new Error("API call failed with error: Sync token is no longer valid, a full sync is required.");
    if (query.syncToken) return { timeZone: "Asia/Jakarta", items: [cancelledEvent], nextSyncToken: "token-2" };
    if (!query.pageToken) return { timeZone: "Asia/Jakarta", items: [timedEvent, allDayEvent], nextPageToken: "page-2" };
    return { timeZone: "Asia/Jakarta", items: [cancelledEvent], nextSyncToken: "token-1" };
  } });
  timeline.setReply(body => ok({ results: (body.events as Json[]).map((event, index) => ({ index, eventId: event.eventId, outcome: "applied" })) }));
  const stats = timeline.call("syncTimeline") as { done: boolean; sent: number };
  assert.equal(stats.done, true); assert.equal(stats.sent, 3);
  assert.equal(listings[0].singleEvents, true); assert.equal(listings[0].showDeleted, true); assert.ok(listings[0].timeMin);
  assert.equal(listings[1].pageToken, "page-2"); assert.equal(listings[1].timeMin, listings[0].timeMin, "page tokens repeat the same parameters");
  const batch = validateEventBatch(timeline.requests[0].body);
  const items = batch.items.map(item => { assert.ok(item.ok); return item.value; });
  assert.equal(items[0].content!.title, "Bakti Sosial");
  assert.equal(items[0].content!.organization, "Kementerian Sosial");
  assert.equal(items[0].content!.description, "Agenda");
  assert.equal(items[0].content!.startAt.toISOString(), "2026-11-20T02:00:00.000Z");
  assert.equal(items[1].status, "confirmed", "tentative events are sent as confirmed");
  assert.equal(items[1].content!.allDay, true);
  assert.equal(items[1].content!.organization, "BEM ITS");
  assert.equal(items[1].content!.startAt.toISOString(), "2026-11-19T17:00:00.000Z", "all-day events start at WIB midnight");
  assert.equal(items[1].content!.endAt.toISOString(), "2026-11-20T17:00:00.000Z", "Google's all-day end date is exclusive");
  assert.equal(validateEventBatch(timeline.requests[1].body).items[0].ok && (validateEventBatch(timeline.requests[1].body).items[0] as { value: { status: string } }).value.status, "cancelled");
  assert.equal(timeline.properties.get("state:timeline:syncToken"), "token-1");

  timeline.setReply(() => ({ status: 503 }));
  timeline.call("syncTimeline");
  assert.equal(listings.at(-1)!.syncToken, "token-1");
  assert.equal(timeline.properties.get("state:timeline:syncToken"), "token-1", "a failed batch keeps the old token");

  timeline.setReply(() => ok({ results: [] }));
  timeline.call("syncTimeline");
  assert.equal(timeline.properties.get("state:timeline:syncToken"), "token-2");

  timeline.properties.set("state:timeline:syncToken", "expired"); tokenExpired = true;
  timeline.call("syncTimeline");
  assert.ok(listings.at(-2)!.timeMin && !listings.at(-2)!.syncToken, "an expired token restarts with a full listing");
  assert.equal(timeline.properties.get("state:timeline:syncToken"), "token-1");
});

// ---- Articles (Google Docs in Drive folders) -----------------------------------------

const ARTICLES_ROOT = "articlesRoot";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
const DOC_TYPE = "application/vnd.google-apps.document";
function useArticleSource() { process.env.ARTICLE_FOLDER_ID = ARTICLES_ROOT; }
const folderEntry = (id: string, name: string, modifiedTime = "2026-12-01T00:00:00.000Z"): DriveFile => ({ id, name, mimeType: FOLDER_TYPE, modifiedTime });
const docEntry = (id: string, modifiedTime = "2026-12-02T00:00:00.000Z"): DriveFile => ({ id, name: "Artikel", mimeType: DOC_TYPE, modifiedTime, lastModifyingUser: { emailAddress: "penulis@its.ac.id" } });
const webp = (id: string, name: string, size = "40000"): DriveFile => ({ id, name, mimeType: "image/webp", size, modifiedTime: "2026-12-01T12:00:00.000Z" });
// What Drive's Markdown export produces: bold keys, escaped brackets and a pasted base64 image.
const DOC_MARKDOWN = [
  "**Penulis:** Akbar, Budi",
  "**Kementerian:** Riset dan Teknologi",
  "Kategori: Kajian",
  "Ringkasan: Ringkasan singkat\\_artikel.",
  "",
  "---",
  "",
  "## Latar Belakang",
  "",
  "Paragraf pertama.",
  "",
  "\\[gambar: foto-kegiatan.webp\\]",
  "",
  "![][image1]",
  "",
  "Paragraf kedua.",
  "",
  "[gambar: Grafik.WEBP | Grafik anggaran]",
  "",
  "[image1]: <data:image/png;base64,iVBORw0KGgo=>",
].join("\n");

test("articles connector turns an article folder into a submission the backend accepts", () => {
  useArticleSource();
  const folders: Record<string, DriveFile[]> = {
    [ARTICLES_ROOT]: [folderEntry("art1", "Kajian Kebijakan Kampus"), { id: "sop", name: "SOP ARTIKEL", mimeType: DOC_TYPE }],
    art1: [docEntry("doc1"), webp("img_a", "foto-kegiatan.webp"), webp("img_b", "grafik.webp")],
  };
  const articles = connector({ properties: { KMITS_ARTICLES_FOLDER_ID: ARTICLES_ROOT }, folders, docs: { doc1: DOC_MARKDOWN } });
  articles.setReply(() => ok({ results: [] }));
  const stats = articles.call("syncArticles") as { folders: number; sent: number; done: boolean };
  assert.equal(stats.folders, 1, "only subfolders are articles"); assert.equal(stats.sent, 1); assert.equal(stats.done, true);
  assert.equal(articles.requests[0].url, "https://kmits.example/api/internal/sync/articles");
  const batch = validateArticleBatch(articles.requests[0].body);
  assert.ok(batch.items[0].ok, JSON.stringify(batch.items[0]));
  const item = batch.items[0].value;
  assert.equal(item.articleId, "art1", "the folder ID is the identity");
  assert.equal(item.sourceUpdatedAt.toISOString(), "2026-12-02T00:00:00.000Z", "the newest file time orders updates");
  assert.equal(item.editorEmail, "penulis@its.ac.id");
  assert.equal(item.content.title, "Kajian Kebijakan Kampus");
  assert.deepEqual(item.content.authors, ["Akbar", "Budi"]);
  assert.equal(item.content.ministry, "Riset dan Teknologi");
  assert.equal(item.content.category, "Kajian");
  assert.equal(item.content.summary, "Ringkasan singkat_artikel.");
  assert.equal(item.content.body, "## Latar Belakang\n\nParagraf pertama.\n\n![](image:img_a)\n\nParagraf kedua.\n\n![Grafik anggaran](image:img_b)",
    "markers become image references and pasted base64 images are dropped");
  assert.deepEqual(plain(item.content.coverImage), { driveFileId: "img_a", alt: "" }, "the first referenced image is the cover");
  assert.equal(item.content.images.length, 2);

  articles.call("syncArticles");
  assert.equal(articles.requests.length, 1, "an unchanged folder is not exported or sent again");
  assert.equal(articles.exports.length, 1);

  folders.art1[0] = docEntry("doc1", "2026-12-03T00:00:00.000Z");
  articles.setReply(() => ({ status: 503 }));
  articles.call("syncArticles");
  articles.setReply(() => ok({ results: [] }));
  articles.call("syncArticles");
  assert.equal(articles.requests.length, 3, "a failed batch is sent again on the next run");
  assert.equal(validateArticleBatch(articles.requests[2].body).items[0].ok, true);
});

test("article separators: typed dashes, a Docs horizontal line, and the em dash Docs autocorrects ---- into", () => {
  const { call } = connector();
  for (const line of ["---", "\---", "***", "___", "—", "– –", "**—**", "———"]) {
    const result = call("articlesParse_", `Penulis: A\nKementerian: B\n${line}\nIsi artikel.`, "Judul", []) as { article?: { body: string }; error?: string };
    assert.equal(result.article?.body, "Isi artikel.", line);
  }
  const plainText = call("articlesParse_", "Penulis: A\nKementerian: B\nKalimat — dengan tanda pisah.\nIsi.", "Judul", []) as { error?: string };
  assert.match(plainText.error ?? "", /garis pemisah/, "an em dash inside text is not a separator");
});

test("articles connector skips folders that break the SOP and the backend enforces image limits", () => {
  useArticleSource();
  const missingSeparator = "Penulis: A\nKementerian: B\n\nIsi tanpa pemisah.";
  const noAuthor = "Kementerian: B\n---\nIsi.";
  const unknownImage = "Penulis: A\nKementerian: B\n---\n[gambar: tidak-ada.webp]";
  const folders: Record<string, DriveFile[]> = {
    [ARTICLES_ROOT]: ["empty", "twoDocs", "noSep", "noAuthor", "noImage", "bigImage", "cover"].map(id => folderEntry(id, `Artikel ${id}`)),
    empty: [webp("i1", "a.webp")],
    twoDocs: [docEntry("d1"), docEntry("d2")],
    noSep: [docEntry("dSep")],
    noAuthor: [docEntry("dAuthor")],
    noImage: [docEntry("dImage")],
    bigImage: [docEntry("dBig"), webp("big", "besar.webp", String(600 * 1024))],
    cover: [docEntry("dCover"), webp("c1", "satu.webp"), webp("c2", "COVER.webp")],
  };
  const articles = connector({ properties: { KMITS_ARTICLES_FOLDER_ID: ARTICLES_ROOT }, folders, docs: {
    dSep: missingSeparator, dAuthor: noAuthor, dImage: unknownImage,
    dBig: "Penulis: A\nKementerian: B\n---\n[gambar: besar.webp]", dCover: "Penulis: A\nKementerian: B\n---\nIsi.",
  } });
  articles.setReply(() => ok({ results: [] }));
  const stats = articles.call("syncArticles") as { skipped: number; sent: number };
  assert.equal(stats.skipped, 5); assert.equal(stats.sent, 2);
  for (const [folder, message] of [["empty", /belum ada file Google Docs/], ["twoDocs", /lebih dari satu file Google Docs/], ["noSep", /garis pemisah/],
    ["noAuthor", /Penulis/], ["noImage", /tidak-ada\.webp/]] as const) {
    assert.ok(articles.logs.some(line => line.includes(`Artikel ${folder}`) && message.test(line)), folder);
  }
  const batch = validateArticleBatch(articles.requests[0].body);
  const byId = Object.fromEntries(batch.items.map(item => [item.ok ? item.value.articleId : item.id, item]));
  assert.equal(byId.bigImage.ok, false);
  assert.equal(!byId.bigImage.ok && byId.bigImage.reason, "INVALID_IMAGES_SIZE", "images over 500 KB are refused by the backend");
  assert.ok(byId.cover.ok);
  assert.equal(byId.cover.ok && byId.cover.value.content.coverImage?.driveFileId, "c2", "a file named cover.webp is the cover");

  const broken = connector({ properties: { KMITS_ARTICLES_FOLDER_ID: ARTICLES_ROOT }, folders: { [ARTICLES_ROOT]: new Error("Drive quota exceeded") } });
  assert.match((broken.call("syncArticles") as { error: string }).error, /quota/);
});

// ---- Setup functions --------------------------------------------------------------

function fakeScriptApp() {
  const triggers: { handler: string; kind: string }[] = [{ handler: "someoneElsesJob", kind: "time" }];
  const builder = (handler: string) => {
    const make = (kind: string) => ({ create: () => { triggers.push({ handler, kind }); } });
    return {
      timeBased: () => ({ everyMinutes: (n: number) => make(`every ${n} minutes`), everyHours: (n: number) => make(`every ${n} hours`) }),
      forUserCalendar: () => ({ onEventUpdated: () => make("calendar change") }),
      forForm: () => ({ onFormSubmit: () => make("form submit") }),
    };
  };
  return {
    triggers,
    ScriptApp: {
      newTrigger: builder,
      getProjectTriggers: () => triggers.map(trigger => ({ getHandlerFunction: () => trigger.handler, trigger })),
      deleteTrigger: (wrapped: { trigger: unknown }) => { triggers.splice(triggers.indexOf(wrapped.trigger as never), 1); },
    },
  };
}

test("installTriggers schedules only configured connectors and removeTriggers keeps other triggers", () => {
  const all = fakeScriptApp();
  const full = connector({ properties: { ...ARCHIVE_PROPS, KMITS_CALENDAR_ID: CALENDAR, KMITS_ARTICLES_FOLDER_ID: ARTICLES_ROOT }, services: { ScriptApp: all.ScriptApp } });
  full.call("installTriggers");
  full.call("installTriggers");
  assert.deepEqual(all.triggers.map(t => `${t.handler}: ${t.kind}`), [
    "someoneElsesJob: time", "syncArchive: every 5 minutes", "syncTimeline: every 15 minutes", "syncTimeline: calendar change",
    "syncArticles: every 15 minutes",
  ], "reinstalling does not duplicate");
  full.call("removeTriggers");
  assert.deepEqual(all.triggers.map(t => t.handler), ["someoneElsesJob"]);

  const archiveOnly = fakeScriptApp();
  connector({ properties: ARCHIVE_PROPS, services: { ScriptApp: archiveOnly.ScriptApp } }).call("installTriggers");
  assert.deepEqual(archiveOnly.triggers.map(t => t.handler), ["someoneElsesJob", "syncArchive"]);
});

test("checkSetup reports each source, the knowledge sheet and the articles folder", () => {
  const setup = connector({
    properties: { ...ARCHIVE_PROPS, KMITS_ARCHIVE_STREAMS: JSON.stringify([STREAM, { streamId: "policy", folderId: "notAFolder", sheetId: "noSheet" }]), KMITS_CALENDAR_ID: CALENDAR, KMITS_ARTICLES_FOLDER_ID: ARTICLES_ROOT },
    sheets: { sheetK: sheetRows(["1", "a", "A", "ristek", ""]) },
    services: {
      Drive: { Files: {
        get: (id: string) => ["folderK", ARTICLES_ROOT].includes(id) ? { id, name: id === "folderK" ? "Keuangan" : "SOP ARTIKEL", mimeType: "application/vnd.google-apps.folder" } : { id, name: "x.pdf", mimeType: "application/pdf" },
        list: () => ({ files: [{ id: "a1" }, { id: "a2" }] }),
      } },
      Calendar: { Calendars: { get: () => ({ summary: "Agenda KM ITS", timeZone: "Asia/Jakarta" }) } },
    },
  });
  setup.setReply(() => ({ status: 200 }));
  const lines = setup.call("checkSetup") as string[];
  assert.deepEqual(lines.map(line => line.slice(0, 4)), ["OK  ", "OK  ", "OK  ", "OK  ", "FAIL", "FAIL", "OK  ", "OK  "]);
  assert.match(lines[2], /"Keuangan"/);
  assert.match(lines[3], /1 rows/);
  assert.match(lines[4], /notAFolder is not a folder/);
  assert.match(lines[5], /LIST KNOWLEDGE export failed \(HTTP 404\)/);
  assert.match(lines[6], /Agenda KM ITS/);
  assert.match(lines[7], /"SOP ARTIKEL" \(2 article folders\)/);
  assert.match((connector({ properties: { KMITS_BACKEND_URL: "" } }).call("checkSetup") as string[])[0], /^FAIL Script Properties/);
});
