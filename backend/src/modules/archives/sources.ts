import { ApiError } from "../../lib/http.ts";
import { setting } from "../../lib/config.ts";
import { SOURCE_ID } from "../../lib/fields.ts";


// A registered Drive folder the connector scans (archive.sources).
export interface ArchiveSource { streamId: string; folderId: string }
// A ministry a document can belong to (archive.ministries). `name` is the
// label used in the LIST KNOWLEDGE sheet; the connector maps it to the ID.
export interface ArchiveMinistry { ministryId: string; name: string }

function readList(name: string, code: string, message: string, check: (item: Record<string, unknown>) => void): unknown[] {
  try {
    const value: unknown = JSON.parse(setting(name) ?? "[]");
    if (!Array.isArray(value) || !value.length) throw Error();
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw Error();
      check(item as Record<string, unknown>);
    }
    return value;
  } catch { throw new ApiError(503, code, message); }
}

function unique(seen: Set<string>, value: unknown) {
  if (typeof value !== "string" || !SOURCE_ID.test(value) || seen.has(value)) throw Error();
  seen.add(value);
}

export function archiveSources(): ArchiveSource[] {
  const streams = new Set<string>();
  const folders = new Set<string>();
  return readList("ARCHIVE_SOURCE_CONFIG", "ARCHIVE_SOURCES_NOT_CONFIGURED", "Valid archive source registration is required.", item => {
    if (Object.keys(item).sort().join(",") !== "folderId,streamId") throw Error();
    unique(streams, item.streamId); unique(folders, item.folderId);
  }) as ArchiveSource[];
}

export function archiveMinistries(): ArchiveMinistry[] {
  const ids = new Set<string>();
  return readList("ARCHIVE_MINISTRIES", "ARCHIVE_MINISTRIES_NOT_CONFIGURED", "Configure archive.ministries with {ministryId, name} entries.", item => {
    if (Object.keys(item).sort().join(",") !== "ministryId,name") throw Error();
    unique(ids, item.ministryId);
    if (typeof item.name !== "string" || !item.name.trim() || item.name.length > 200) throw Error();
  }) as ArchiveMinistry[];
}
