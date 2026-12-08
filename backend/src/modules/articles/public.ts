import type { Filter } from "mongodb";
import { ApiError, defineHandler } from "../../lib/http.ts";
import { findPage, readPagination, rejectUnknownQuery } from "../../lib/pagination.ts";
import { pathId, UUID_PATTERN } from "../../lib/request.ts";
import { articleSettings } from "./config.ts";
import type { ArticleRecord } from "./models.ts";
import { IMAGE_TOKEN } from "./validation.ts";
import { getArticleStore } from "./store.ts";

const publishedQuery: Filter<ArticleRecord> = { isPublished: true, published: { $ne: null } };

function notFound() { return new ApiError(404, "ARTICLE_NOT_FOUND", "The article was not found."); }

/** Drive thumbnail URL used for article images (the Website folder is link-shared). */
export const imageUrl = (driveFileId: string) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w1600`;

/** The body with image:<id> references turned into thumbnail URLs for the website. */
export function renderBody(body: string): string {
  return body.replace(IMAGE_TOKEN, (match, id: string) => match.replace(`(image:${id})`, `(${imageUrl(id)})`));
}

// Public responses read only the published copy, never the draft or source.
export function publicArticle(record: ArticleRecord, withBody: boolean) {
  const published = record.published!;
  const { title, summary, category, ministry, authors, coverImage, body } = published.content;
  const images = published.content.images ?? [];
  return {
    id: record._id, title, summary, category, ministry, authors, coverImage,
    images: images.map(image => ({ driveFileId: image.driveFileId, url: imageUrl(image.driveFileId) })),
    publishedAt: record.firstPublishedAt, updatedAt: published.publishedAt,
    ...(withBody ? { body: renderBody(body) } : {}),
  };
}

export const articlesList = defineHandler("articles.list", async (request) => {
  const url = new URL(request.url);
  rejectUnknownQuery(url, ["limit", "offset"]);
  const settings = articleSettings();
  const page = readPagination(url, settings.pageDefaultLimit, settings.pageMaxLimit);
  const { articles } = await getArticleStore();
  return findPage(articles, publishedQuery, { firstPublishedAt: -1, _id: 1 }, page, record => publicArticle(record, false));
});

export const articlesDetail = defineHandler("articles.detail", async (request) => {
  const id = pathId(request);
  if (!id || !UUID_PATTERN.test(id)) throw notFound();
  const { articles } = await getArticleStore();
  const record = await articles.findOne({ _id: id, ...publishedQuery });
  if (!record) throw notFound();
  return publicArticle(record, true);
});
