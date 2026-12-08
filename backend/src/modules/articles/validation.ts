import { parseBatch, type ParsedItem } from "../../lib/batch-sync.ts";
import { payloadHash } from "../../lib/canonical.ts";
import { FieldError, identifier, instant, record, text, textList } from "../../lib/fields.ts";
import { ApiError } from "../../lib/http.ts";
import { articleSettings, type ArticleSettings } from "./config.ts";
import type { ArticleContent } from "./models.ts";

export const CONTENT_FIELDS = ["title", "summary", "category", "ministry", "authors", "coverImage", "images", "body"] as const;
// Image references in the Markdown body; the connector writes them from [gambar: nama.webp] markers.
export const IMAGE_TOKEN = /!\[[^\]\n]*\]\(image:([A-Za-z0-9_-]{1,200})\)/g;
const ARTICLE_ID = /^[A-Za-z0-9_-]{1,512}$/;

export interface ArticleItem {
  articleId: string; sourceUpdatedAt: Date; editorEmail: string | null;
  content: ArticleContent; fingerprint: string; itemFingerprint: string;
}
export interface ArticleBatch { folderId: string; items: ParsedItem<ArticleItem>[] }

export function invalidArticleBatch(): never {
  throw new ApiError(422, "INVALID_ARTICLE_BATCH", "Article batch does not match the ingestion schema or registered form.");
}

export function contentFingerprint(content: ArticleContent): string { return payloadHash(content); }

function coverImage(value: unknown): ArticleContent["coverImage"] {
  if (value === undefined || value === null) return null;
  const image = record(value, ["driveFileId", "alt"], "coverImage");
  return { driveFileId: identifier(image.driveFileId, 200, "coverImage.driveFileId"), alt: text(image.alt, 300, "coverImage.alt", "") };
}

function images(value: unknown, settings: ArticleSettings): ArticleContent["images"] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > settings.imageMaxCount) throw new FieldError("images");
  const seen = new Set<string>();
  return value.map(item => {
    const image = record(item, ["driveFileId", "name", "mimeType", "size"], "images");
    const driveFileId = identifier(image.driveFileId, 200, "images.driveFileId");
    if (seen.has(driveFileId)) throw new FieldError("images.driveFileId");
    seen.add(driveFileId);
    // Stored images drop mimeType, so admin edits re-validate by name; the connector sends both.
    if (image.mimeType !== undefined && image.mimeType !== "image/webp") throw new FieldError("images.mimeType");
    const name = text(image.name, 300, "images.name");
    if (!/\.webp$/i.test(name)) throw new FieldError("images.name");
    if (!Number.isSafeInteger(image.size) || (image.size as number) < 1 || (image.size as number) > settings.imageMaxBytes) throw new FieldError("images.size");
    return { driveFileId, name, size: image.size as number };
  });
}

// Shared by ingestion and admin edits so both enforce the same template rules.
export function normalizeContent(value: Record<string, unknown>, settings: ArticleSettings): ArticleContent {
  const image = coverImage(value.coverImage);
  const content: ArticleContent = {
    schemaVersion: 1,
    title: text(value.title, 300, "title"),
    summary: text(value.summary, settings.summaryMaxChars, "summary", ""),
    category: text(value.category, 100, "category", ""),
    ministry: text(value.ministry, 200, "ministry", ""),
    authors: textList(value.authors, 30, 200, "authors"),
    coverImage: image,
    images: images(value.images, settings),
    body: text(value.body, settings.bodyMaxChars, "body"),
  };
  // The cover and every body reference must be one of the article's own images.
  const known = new Set(content.images.map(item => item.driveFileId));
  if (image && content.images.length && !known.has(image.driveFileId)) throw new FieldError("coverImage.driveFileId");
  for (const match of content.body.matchAll(IMAGE_TOKEN)) if (!known.has(match[1])) throw new FieldError("body");
  return content;
}

function email(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const result = text(value, 320, "editorEmail");
  if (!/^[^\s@]+@[^\s@]+$/.test(result)) throw new FieldError("editorEmail");
  return result;
}

export function parseArticleItem(input: unknown, settings: ArticleSettings): ArticleItem {
  const value = record(input, ["articleId", "sourceUpdatedAt", "editorEmail", "article"], "submission");
  const articleId = identifier(value.articleId, 512, "articleId");
  const sourceUpdatedAt = instant(value.sourceUpdatedAt, "sourceUpdatedAt");
  const editorEmail = email(value.editorEmail);
  const article = record(value.article, ["schemaVersion", ...CONTENT_FIELDS], "article");
  if (article.schemaVersion !== 1) throw new FieldError("schemaVersion");
  const content = normalizeContent(article, settings);
  return {
    articleId, sourceUpdatedAt, editorEmail, content,
    fingerprint: contentFingerprint(content),
    itemFingerprint: payloadHash({ content, editorEmail }),
  };
}

export function validateArticleBatch(input: unknown): ArticleBatch {
  const settings = articleSettings();
  const items = parseBatch(input, {
    sourceKey: "folderId", expectedSource: settings.folderId,
    itemsKey: "articles", maxItems: settings.syncMaxItems,
    idKey: "articleId", idPattern: ARTICLE_ID,
    invalid: invalidArticleBatch,
    parseItem: item => parseArticleItem(item, settings),
  });
  return { folderId: settings.folderId, items };
}
