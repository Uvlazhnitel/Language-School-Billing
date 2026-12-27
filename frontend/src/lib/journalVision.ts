import {
  getTransport,
  type JournalDecisions,
  type JournalPrepareRequest,
  type PhotoPage,
  type PhotoPageEdit,
  type PhotoReviewRequest,
  type PhotoSession,
} from "./api";

export const MAX_PHOTOS = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;

export function photoFilesError(files: File[]): string {
  if (
    files.length > MAX_PHOTOS ||
    files.reduce((total, file) => total + file.size, 0) > MAX_TOTAL_BYTES
  )
    return "photoLimit";
  for (const file of files) {
    if (!/\.(jpe?g|png)$/i.test(file.name) || !file.size) return "invalidImage";
    if (file.size > MAX_FILE_BYTES) return "photoLimit";
  }
  return "";
}

export function pageEdit(page: PhotoPage): PhotoPageEdit {
  return {
    hash: page.hash,
    confirmed: page.confirmed,
    excluded: page.excluded,
    reason: page.reason,
    blocks: structuredClone(page.blocks),
  };
}

export function photoExclusions(session: PhotoSession) {
  const result: Array<{ name: string; source: string; reason: string }> = [];
  for (const page of session.pages) {
    if (page.excluded) {
      result.push({ name: page.filename, source: page.filename, reason: page.reason ?? "" });
      continue;
    }
    for (const block of page.blocks) {
      const source = `${page.filename} · #${block.id}`;
      if (block.excluded) {
        result.push({ name: block.label || `#${block.id}`, source, reason: block.reason ?? "" });
        continue;
      }
      for (const column of block.columns)
        if (column.excluded)
          result.push({
            name: column.rawDate || `#${column.id}`,
            source,
            reason: column.reason ?? "",
          });
      for (const row of block.rows)
        if (row.excluded || row.removed)
          result.push({ name: row.rawName || `#${row.id}`, source, reason: row.reason ?? "" });
    }
  }
  return result;
}

export async function recognizeJournalPhotos(
  files: File[],
  teacherId: number,
  year: number,
  month: number,
  signal?: AbortSignal
) {
  return (await getTransport()).recognizeJournalPhotos(files, teacherId, year, month, signal);
}
export async function retryJournalPhoto(
  id: string,
  revision: number,
  file: File,
  signal?: AbortSignal
) {
  return (await getTransport()).retryJournalPhoto(id, revision, file, signal);
}
export async function getJournalPhotoSession(id: string, signal?: AbortSignal) {
  return (await getTransport()).getJournalPhotoSession(id, signal);
}
export async function reviewJournalPhotos(
  id: string,
  review: PhotoReviewRequest,
  signal?: AbortSignal
) {
  return (await getTransport()).reviewJournalPhotos(id, review, signal);
}
export async function cancelJournalPhotos(id: string) {
  return (await getTransport()).cancelJournalPhotos(id);
}
export async function rematchJournalPhotos(
  id: string,
  revision: number,
  decisions: JournalDecisions,
  signal?: AbortSignal
) {
  return (await getTransport()).rematchJournalPhotos(id, revision, decisions, signal);
}
export async function prepareJournalPhotos(
  id: string,
  revision: number,
  review: JournalPrepareRequest,
  signal?: AbortSignal
) {
  return (await getTransport()).prepareJournalPhotos(id, revision, review, signal);
}
