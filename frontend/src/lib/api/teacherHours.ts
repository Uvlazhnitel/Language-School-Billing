export type TeacherHoursDecision = { id: string; action: "include" | "exclude"; reason: string };
export type TeacherLessonExclusion = { id: string; reason: string };
export type TeacherHoursRequest = {
  sourceIds: string[] | null;
  decisions?: TeacherHoursDecision[];
  lessonExclusions?: TeacherLessonExclusion[];
  acknowledgedOverlaps?: string[];
  useCurrentRate?: boolean;
};
export type TeacherHoursLocation = {
  importId: string;
  sourceSheet?: string;
  sourceLabel?: string;
  block?: number;
  row?: number;
  column?: number;
};
export type TeacherHoursIssue = TeacherHoursLocation & {
  id: string;
  code: string;
  studentName?: string;
  originalReason?: string;
  invoiceStatus?: string;
  values?: { column: number; date?: string; hours: number | null; rawValue?: string }[];
  canInclude: boolean;
  decision?: TeacherHoursDecision;
};
export type TeacherLesson = TeacherHoursLocation & {
  id: string;
  date: string;
  courseId?: number;
  courseName?: string;
  type: string;
  hours: number | null;
  complete: boolean;
  excluded: boolean;
  exclusionReason?: string;
  rows: {
    row: number;
    name: string;
    studentId?: number;
    hours: number | null;
    included: boolean;
  }[];
};
export type TeacherHoursSource = {
  importId: string;
  filename: string;
  sourceType: string;
  fingerprint: string;
  appliedAt?: string;
  status: string;
  groupHours: number | null;
  individualHours: number | null;
  totalHours: number | null;
  unavailableReason?: string;
};
export type MonthlyTeacherHours = {
  teacherId: number;
  teacherName: string;
  isActive: boolean;
  status: string;
  currentRateCents: number;
  rateCents: number;
  savedRateCents?: number;
  groupHours: number | null;
  individualHours: number | null;
  totalHours: number | null;
  compensationCents: number | null;
  sourceCount: number;
  suggestedSourceId?: string;
  selectedSourceIds: string[];
  newSources: boolean;
  version: number;
  confirmedAt?: string;
  confirmedBy?: number;
};
export type TeacherHoursList = {
  teachers: MonthlyTeacherHours[];
  confirmedCents: number;
  reviewableCents: number;
};
export type TeacherHoursReview = {
  teacher: MonthlyTeacherHours;
  sources: TeacherHoursSource[];
  request: TeacherHoursRequest;
  issues: TeacherHoursIssue[];
  lessons: TeacherLesson[];
  overlaps: {
    id: string;
    firstLessonId: string;
    secondLessonId: string;
    exact: boolean;
    acknowledged: boolean;
  }[];
  courseTotals: { courseId?: number; courseName?: string; type: string; hours: number }[];
  groupHours: number | null;
  individualHours: number | null;
  totalHours: number | null;
  rateCents: number;
  compensationCents: number | null;
  ready: boolean;
  snapshotToken?: string;
};
