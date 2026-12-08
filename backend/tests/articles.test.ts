import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ApiError } from "../src/lib/http.ts";
import { validateArticleBatch } from "../src/modules/articles/validation.ts";
import { article, articleBatch, FOLDER, submission } from "./fixtures/articles.ts";

const originalEnvironment = { ...process.env };
process.env.ARTICLE_FOLDER_ID = FOLDER;
afterEach(() => { process.env = { ...originalEnvironment, ARTICLE_FOLDER_ID: FOLDER }; });

const rejected = (error: unknown) => error instanceof ApiError && error.status === 422 && error.code === "INVALID_ARTICLE_BATCH";
const reasons = (...items: unknown[]) => validateArticleBatch(articleBatch(...items)).items.map(item => item.ok ? "ok" : item.reason);

test("envelope rejects other forms, versions, unknown keys and item counts", () => {
  assert.throws(() => validateArticleBatch({ ...articleBatch(submission()), folderId: "other" }), rejected);
  assert.throws(() => validateArticleBatch({ ...articleBatch(submission()), protocolVersion: 2 }), rejected);
  assert.throws(() => validateArticleBatch({ ...articleBatch(submission()), extra: 1 }), rejected);
  assert.throws(() => validateArticleBatch(articleBatch()), rejected);
  process.env.ARTICLE_SYNC_MAX_ITEMS = "1";
  assert.throws(() => validateArticleBatch(articleBatch(submission("a"), submission("b"))), rejected);
  delete process.env.ARTICLE_FOLDER_ID;
  assert.throws(() => validateArticleBatch(articleBatch(submission())), (error: unknown) => error instanceof ApiError && error.code === "ARTICLES_NOT_CONFIGURED");
});

test("schema v1 defaults optional fields and rejects template violations per item", () => {
  const minimal = validateArticleBatch(articleBatch({ articleId: "min", sourceUpdatedAt: "2026-11-16T00:00:00Z", article: { schemaVersion: 1, title: "Title", body: "Body" } })).items[0];
  assert.ok(minimal.ok);
  assert.deepEqual(minimal.value.content, { schemaVersion: 1, title: "Title", summary: "", category: "", ministry: "", authors: [], coverImage: null, images: [], body: "Body" });
  assert.equal(minimal.value.editorEmail, null);
  assert.deepEqual(reasons(
    submission("ok"),
    submission("notes", undefined, { notes: "private" }),
    submission("v2", undefined, { schemaVersion: 2 }),
    submission("nobody", undefined, { body: "" }),
    submission("image", undefined, { coverImage: { driveFileId: "bad id" } }),
    submission("mail", undefined, {}, { editorEmail: "not-an-email" }),
    submission("when", "16/11/2026"),
  ), ["ok", "INVALID_ARTICLE", "INVALID_SCHEMA_VERSION", "INVALID_BODY", "INVALID_COVER_IMAGE_DRIVE_FILE_ID", "INVALID_EDITOR_EMAIL", "INVALID_SOURCE_UPDATED_AT"]);
});

test("body and summary limits are configurable and fingerprints ignore key order", () => {
  process.env.ARTICLE_BODY_MAX_CHARS = "10";
  process.env.ARTICLE_SUMMARY_MAX_CHARS = "6";
  assert.deepEqual(reasons(submission("long", undefined, { body: "x".repeat(11) }), submission("teaser", undefined, { summary: "seven!!" })), ["INVALID_BODY", "INVALID_SUMMARY"]);
  delete process.env.ARTICLE_BODY_MAX_CHARS; delete process.env.ARTICLE_SUMMARY_MAX_CHARS;
  const reordered = Object.fromEntries(Object.entries(article()).reverse());
  const [first, second] = validateArticleBatch(articleBatch(submission("a"), { ...submission("b"), article: reordered })).items;
  assert.ok(first.ok && second.ok);
  assert.equal(first.value.fingerprint, second.value.fingerprint);
});

test("images follow the SOP: at most 3 .webp files of at most 500 KB, referenced by the body and cover", () => {
  const webp = (id: string, extra: Record<string, unknown> = {}) => ({ driveFileId: id, name: `${id}.webp`, mimeType: "image/webp", size: 400 * 1024, ...extra });
  const withImages = (id: string, images: unknown[], extra: Record<string, unknown> = {}) => submission(id, undefined, { coverImage: null, images, ...extra });
  const good = validateArticleBatch(articleBatch(withImages("good", [webp("img1"), webp("img2")], {
    coverImage: { driveFileId: "img2", alt: "" }, body: "Intro\n\n![Foto kegiatan](image:img1)\n\nAkhir.",
  }))).items[0];
  assert.ok(good.ok);
  assert.deepEqual(good.value.content.images, [{ driveFileId: "img1", name: "img1.webp", size: 409600 }]
    .concat([{ driveFileId: "img2", name: "img2.webp", size: 409600 }]));
  assert.deepEqual(reasons(
    withImages("four", [webp("a"), webp("b"), webp("c"), webp("d")]),
    withImages("big", [webp("a", { size: 500 * 1024 + 1 })]),
    withImages("png", [webp("a", { mimeType: "image/png" })]),
    withImages("name", [webp("a", { name: "a.png" })]),
    withImages("dupe", [webp("a"), webp("a")]),
    withImages("cover", [webp("a")], { coverImage: { driveFileId: "elsewhere", alt: "" } }),
    withImages("token", [webp("a")], { body: "![x](image:elsewhere)" }),
    withImages("ok", [webp("a")], { body: "![x](image:a)" }),
  ), ["INVALID_IMAGES", "INVALID_IMAGES_SIZE", "INVALID_IMAGES_MIME_TYPE", "INVALID_IMAGES_NAME", "INVALID_IMAGES_DRIVE_FILE_ID", "INVALID_COVER_IMAGE_DRIVE_FILE_ID", "INVALID_BODY", "ok"]);
  process.env.ARTICLE_IMAGE_MAX_COUNT = "1";
  assert.deepEqual(reasons(withImages("two", [webp("a"), webp("b")])), ["INVALID_IMAGES"]);
  delete process.env.ARTICLE_IMAGE_MAX_COUNT;
});
