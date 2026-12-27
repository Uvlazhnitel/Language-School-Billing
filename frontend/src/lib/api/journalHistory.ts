import type { JournalImportCounts, JournalLessonColumn, JournalStudent } from "./types";

export type JournalHistoryFilter = {
  year?: number;
  month?: number;
  teacherId?: number;
  status?: "applied" | "prepared" | "all";
  sourceType?: "xlsx" | "photo";
  offset?: number;
};

export type JournalHistoryRow = {
  importId: string;
  teacherId: number;
  teacherName?: string;
  year: number;
  month: number;
  sourceType: string;
  sourceFilename?: string;
  sourceFingerprint?: string;
  photoCount: number | null;
  status: string;
  createdAt: string;
  appliedAt?: string;
  administratorId?: number;
  administrator?: string;
  processedStudents: number | null;
  studentHours: number | null;
  provisionalTeacherHours: number | null;
  teacherHoursStatus?: string;
};

export type JournalHistoryList = {
  items: JournalHistoryRow[];
  teachers: { id: number; name?: string }[];
  nextOffset: number | null;
  previousOffset: number | null;
};

export type HistoryStudent = {
  rawName: string;
  sourceRow: number;
  attendanceEntries: JournalStudent["attendanceEntries"] | null;
  totalHours: number | null;
  studentId?: number;
  studentName?: string;
  excluded: boolean | null;
  exclusionReason?: string;
  billingExcluded?: boolean;
  billingExclusionReason?: string;
};

export type HistoryBlock = {
  sourceSheet: string;
  sourceStartRow: number;
  sourceLabel?: string;
  lessonType: string;
  lessonColumns: JournalLessonColumn[] | null;
  students: HistoryStudent[] | null;
  teacherHours: number | null;
  provisional: boolean | null;
  courseId?: number;
  courseName?: string;
};

export type HistoryPair = {
  studentId: number;
  courseId: number;
  studentName: string;
  courseName: string;
  lessonType: string;
  billingMode: string;
  importedHours: number | null;
  existingQuantity: number | null;
  finalQuantity: number | null;
  difference: number | null;
  status: string;
  invoiceStatus?: string;
  issues: string[] | null;
  decision?: {
    complete: boolean | null;
    overlapConfirmed: boolean | null;
    zeroConfirmed: boolean | null;
    subscriptionQuantity: number | null;
    subscriptionConfirmed: boolean | null;
    excluded: boolean | null;
    exclusionReason?: string;
  };
};

export type HistoryInvoiceLine = {
  description: string;
  qty: number | null;
  unitPriceCents: number | null;
  amountCents: number | null;
};

export type HistoryInvoice = {
  studentId: number;
  studentName: string;
  invoiceId?: number;
  status?: string;
  action: string;
  beforeTotalCents: number | null;
  afterTotalCents: number | null;
  beforeLines: HistoryInvoiceLine[] | null;
  afterLines: HistoryInvoiceLine[] | null;
};

export type HistoryPhotos = {
  images: { filename: string; included: boolean | null; exclusionReason?: string }[] | null;
  usage: {
    model?: string;
    requests: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
  } | null;
  pages:
    | {
        filename: string;
        status: string;
        confirmed: boolean | null;
        excluded: boolean | null;
        reason?: string;
        errorCode?: string;
        incomplete: boolean | null;
        reviewChanged?: boolean | null;
        exclusions:
          | {
              kind: string;
              block: number;
              row?: number;
              column?: number;
              label?: string;
              reason?: string;
            }[]
          | null;
      }[]
    | null;
  overlapsConfirmed: boolean | null;
  overlapCount: number | null;
};

export type JournalHistoryDetail = JournalHistoryRow & {
  blocks: HistoryBlock[] | null;
  pairs: HistoryPair[] | null;
  invoices: HistoryInvoice[] | null;
  warnings:
    | {
        code: string;
        sourceSheet?: string;
        sourceRow?: number;
        sourceColumn?: number;
        state: string;
      }[]
    | null;
  counts: Partial<JournalImportCounts> | null;
  sourceTeacherHours: number | null;
  sourceGroupHours: number | null;
  sourceIndividualHours: number | null;
  sourceProvisional: boolean | null;
  priorImportId?: string;
  photos?: HistoryPhotos;
};
