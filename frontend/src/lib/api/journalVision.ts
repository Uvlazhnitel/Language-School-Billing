import type { JournalPreview } from "./types";

export type PhotoStatus = "readable" | "blank" | "unreadable" | "ambiguous";
export type PhotoCell = { columnId: number; rawValue: string; status: PhotoStatus };
export type PhotoColumn = {
  id: number;
  rawDate: string;
  status: PhotoStatus;
  excluded?: boolean;
  reason?: string;
};
export type PhotoRow = {
  id: number;
  rawName: string;
  status: PhotoStatus;
  cells: PhotoCell[];
  excluded?: boolean;
  removed?: boolean;
  reason?: string;
};
export type PhotoBlock = {
  id: number;
  label: string;
  incomplete: boolean;
  columns: PhotoColumn[];
  rows: PhotoRow[];
  excluded?: boolean;
  reason?: string;
};
export type PhotoPageEdit = {
  hash: string;
  confirmed: boolean;
  excluded: boolean;
  reason?: string;
  blocks: PhotoBlock[];
};
export type PhotoIssue = { code: string; blockId?: number; rowId?: number; columnId?: number };
export type PhotoUsage = {
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
};
export type PhotoPage = PhotoPageEdit & {
  filename: string;
  status: "pending" | "recognized" | "failed";
  errorCode?: string;
  incomplete: boolean;
  issues: PhotoIssue[];
  totals: Array<{
    blockId: number;
    lessonType: "individual" | "group" | "unknown";
    teacherHours: number;
    rows: Array<{ rowId: number; hours: number; complete: boolean }>;
  }>;
  usage: PhotoUsage;
};
export type PhotoSession = {
  id: string;
  revision: number;
  sourceFingerprint: string;
  expiresAt: string;
  metadata: Pick<JournalPreview, "teacherId" | "year" | "month" | "sourceFilename" | "sourceType">;
  pages: PhotoPage[];
  overlaps: Array<{
    firstHash: string;
    firstBlock: number;
    secondHash: string;
    secondBlock: number;
  }>;
  overlapsConfirmed: boolean;
  ready: boolean;
  preview?: JournalPreview;
  usage: PhotoUsage;
};
export type PhotoReviewRequest = {
  revision: number;
  pages: PhotoPageEdit[];
  confirmOverlaps: boolean;
};
export type PhotoRecognitionRef = { id: string; revision: number };
