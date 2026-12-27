import type { JournalHistoryDetail, JournalHistoryFilter, JournalHistoryList } from "./journalHistory";
import type { MonthlyTeacherHours, TeacherHoursList, TeacherHoursRequest, TeacherHoursReview } from "./teacherHours";
import type { PhotoSession, PhotoReviewRequest } from "./journalVision";
export type TransportCapabilities = {
  canDownloadPdf: boolean;
  canSendEmail: boolean;
  canViewInvoiceArchive: boolean;
};

export type BootstrapResult = {
  ready: boolean;
  locale: string;
  capabilities: TransportCapabilities;
  authRequired: boolean;
  session: SessionInfo;
};

export type SessionUser = {
  id: number;
  username: string;
  role: string;
};

export type UserDTO = {
  id: number;
  username: string;
  role: string;
  isActive: boolean;
};

export type SessionInfo = {
  authenticated: boolean;
  user?: SessionUser;
  locale: string;
  capabilities: Record<string, boolean>;
  ready: boolean;
};

export type BackupResult = {
  filename: string;
  path?: string;
};

export type EnsurePdfResult = {
  filename: string;
  localPath?: string;
  downloadUrl?: string;
};

export type EnsureAllPDFsItemResult = {
  invoiceId: number;
  number: string;
  studentName: string;
  status: InvoiceStatus;
  result: "generated" | "already_ready" | "failed";
  message?: string;
};

export type EnsureAllPDFsResult = {
  year: number;
  month: number;
  processed: number;
  generatedCount: number;
  alreadyReadyCount: number;
  failedCount: number;
  items: EnsureAllPDFsItemResult[];
};

export type InvoiceEmailPreviewResult = {
  to: string;
  subject: string;
  body: string;
  attachmentFilename: string;
};

export type InvoiceEmailSendResult = {
  to: string;
  subject: string;
  attachmentFilename: string;
  sentAt: string;
};

export type InvoiceEmailSettingsDTO = {
  subjectTemplate: string;
  bodyTemplate: string;
  replyTo: string;
  availablePlaceholders: string[];
};

export type InvoiceArchiveInvoiceDTO = {
  invoiceId: number;
  year: number;
  month: number;
  number: string;
  studentName: string;
  recipientName: string;
  total: number;
  status: string;
  pdfStatus: "ready" | "missing" | "outdated" | "error";
  pdfFilename?: string;
  pdfUpdatedAt?: string;
  openUrl?: string;
  downloadUrl?: string;
};

export type InvoiceArchiveMonthDTO = {
  month: number;
  count: number;
  readyPdfCount: number;
  missingPdfCount: number;
  zipDownloadUrl?: string;
  expandedByDefault: boolean;
  invoices: InvoiceArchiveInvoiceDTO[];
};

export type InvoiceArchiveYearDTO = {
  year: number;
  count: number;
  expandedByDefault: boolean;
  months: InvoiceArchiveMonthDTO[];
};

export type InvoiceArchiveResult = {
  years: InvoiceArchiveYearDTO[];
};

export type Row = {
  enrollmentId: number;
  enrollmentVersion: number;
  studentId: number;
  studentName: string;
  courseId: number;
  courseName: string;
  courseType: CourseType;
  teacherId?: number;
  teacherName: string;
  billingMode: BillingMode;
  lessonPrice: number;
  subscriptionLessonPrice: number;
  hours: number;
  hasRecord: boolean;
  canDelete: boolean;
  attendanceLocked: boolean;
  invoiceStatus?: InvoiceStatus;
};

export type StudentDTO = {
  id: number;
  version: number;
  fullName: string;
  createdAt: string;
  personalCode: string;
  phone: string;
  email: string;
  note: string;
  isMinor: boolean;
  payerName: string;
  payerRole: string;
  isActive: boolean;
  balance: number;
  debt: number;
};

export type StudentDuplicateCheckResult = {
  exactMatch?: StudentDTO;
  possibleMatches: StudentDTO[];
};

export type StudentCreateInput = {
  fullName: string;
  personalCode: string;
  phone: string;
  email: string;
  note: string;
  isMinor: boolean;
  payerName: string;
  payerRole: string;
};

export type TeacherDTO = {
  id: number;
  fullName: string;
  isActive: boolean;
};

export type CourseDTO = {
  id: number;
  version: number;
  name: string;
  teacherId?: number;
  teacherName: string;
  type: CourseType;
  lessonPrice: number;
  subscriptionPrice: number;
};

export type EnrollmentDTO = {
  isActive?: boolean;
  id: number;
  version: number;
  studentId: number;
  studentName: string;
  courseId: number;
  courseName: string;
  courseType: CourseType;
  teacherId?: number;
  teacherName: string;
  billingMode: BillingMode;
  chargeMaterials: boolean;
  lessonPriceOverride: number;
  subscriptionLessonPrice: number;
  note: string;
  createdAt: string;
};

export type EnrollmentCreateInput = {
  courseId: number;
  billingMode: EnrollmentDTO["billingMode"];
  chargeMaterials: boolean;
  lessonPriceOverride: number;
  subscriptionLessonPrice: number;
  note: string;
};

export type StudentOnboardingResult = {
  student: StudentDTO;
  enrollments: EnrollmentDTO[];
  enrollment?: EnrollmentDTO;
};

export type EnrollmentBulkCreateResult = {
  enrollments: EnrollmentDTO[];
  skippedCourseIds: number[];
};

export type CourseMonthSubscriptionDTO = {
  courseId: number;
  year: number;
  month: number;
  lessonsHeld: number;
};

export type InvoiceListItem = {
  paid?: number;
  remaining?: number;
  id: number;
  version: number;
  studentId: number;
  studentName: string;
  year: number;
  month: number;
  total: number;
  status: InvoiceStatus;
  pdfReady: boolean;
  linesCount: number;
  number?: string;
  eventDate: string;
  lastEmailedAt?: string;
  lastEmailedTo?: string;
  emailCommunicationStatus: "not_sent" | "sent" | "failed" | "stale";
  lastEmailError?: string;
  canReopenDraft?: boolean;
  reopenCreditAmount?: number;
  reopenBlockedPaymentAmount?: number;
};

export type InvoiceListItemView = InvoiceListItem;

export type InvoiceLine = {
  enrollmentId: number;
  description: string;
  qty: number;
  unitPrice: number;
  amount: number;
};

export type InvoiceDTO = {
  id: number;
  version: number;
  studentId: number;
  studentName: string;
  recipientName: string;
  recipientPhone: string;
  recipientEmail: string;
  childName: string;
  studentPersonalCode: string;
  isMinor: boolean;
  year: number;
  month: number;
  total: number;
  status: InvoiceStatus;
  pdfReady: boolean;
  number?: string;
  lastEmailedAt?: string;
  lastEmailedTo?: string;
  emailCommunicationStatus: "not_sent" | "sent" | "failed" | "stale";
  lastEmailError?: string;
  canReopenDraft?: boolean;
  reopenCreditAmount?: number;
  reopenBlockedPaymentAmount?: number;
  lines: InvoiceLine[];
};

export type ReopenDraftResult = {
  restoredCredit: number;
};

export type GenerateResult = {
  created: number;
  updated: number;
  skippedHasInvoice: number;
  skippedNoLines: number;
};

export type IssueResult = {
  number: string;
  pdfReady: boolean;
  pdfStatus: "ready" | "pending";
};
export type IssueAllResult = {
  count: number;
  pdfPaths: string[];
  generatedCount: number;
  pendingCount: number;
};

export type PaymentDTO = {
  id: number;
  studentId: number;
  receiptId?: number;
  invoiceId?: number;
  paidAt: string;
  amount: number;
  method: PaymentMethod;
  note: string;
  createdAt: string;
};

export type DebtorDTO = {
  isActive: boolean;
  studentId: number;
  studentName: string;
  debt: number;
  totalInvoiced: number;
  totalPaid: number;
};

export type InvoiceSummaryDTO = {
  invoiceId: number;
  total: number;
  paid: number;
  remaining: number;
  status: string;
  number?: string;
};

export type DebtInvoiceDTO = {
  invoiceId: number;
  year: number;
  month: number;
  number?: string;
  total: number;
  paid: number;
  remaining: number;
  status: string;
};

export type BalanceDTO = {
  unallocatedCredit?: number;
  studentId: number;
  studentName: string;
  totalInvoiced: number;
  totalPaid: number;
  balance: number;
  debt: number;
};

export type MonthOverviewDTO = {
  year: number;
  month: number;
  activeStudents: number;
  activeCourses: number;
  enrollments: number;
  perLessonEnrollments: number;
  attendanceFilled: number;
  attendanceMissing: number;
  subscriptionCoursesTracked: number;
  subscriptionFilled: number;
  subscriptionMissing: number;
  monthControlTotal: number;
  monthControlFilled: number;
  monthControlMissing: number;
  draftInvoices: number;
  issuedInvoices: number;
  paidInvoices: number;
  pendingPdfInvoices: number;
  readyPdfInvoices: number;
  monthInvoicesTotal: number;
  emailedInvoices: number;
  notEmailedInvoices: number;
  overdueInvoicesCount: number;
  requiredStepsTotal: number;
  requiredStepsDone: number;
  monthClosingProgressPct: number;
  monthClosingStage:
    | "collecting_data"
    | "ready_to_issue"
    | "ready_to_generate_pdf"
    | "ready_to_send"
    | "ready_to_close";
  monthReadyToClose: boolean;
  totalIssued: number;
  totalPaid: number;
  paymentsMonthTotal: number;
  paymentsMonthCashTotal: number;
  paymentsMonthBankTotal: number;
  unlinkedCreditTotal: number;
  monthDebtTotal: number;
  historicalDebtTotal: number;
  actionQueueCount: number;
  debtorsCount: number;
  totalDebt: number;
};

export type PaymentReceiptDTO = {
  id: string;
  studentId: number;
  studentName: string;
  amount: number;
  method: PaymentMethod;
  paidAt: string;
  note: string;
  allocations: { invoiceId: number; invoiceNumber?: string; amount: number }[];
  unallocatedAmount: number;
} & (
  | { receiptId: number; legacyPaymentId?: never }
  | { receiptId?: never; legacyPaymentId: number }
);

export type AuditLogItem = {
  id: number;
  actorUserId?: number;
  actorLabel: string;
  entityType: string;
  entityId?: number;
  action: string;
  summary: string;
  beforeJson: string;
  afterJson: string;
  studentId?: number;
  invoiceId?: number;
  createdAt: string;
};

export type AuditLogListResult = {
  items: AuditLogItem[];
  total: number;
  page: number;
  pageSize: number;
};

export type CourseType = "group" | "individual";
export type BillingMode = "subscription" | "per_lesson";
export type InvoiceStatus =
  | "draft"
  | "issued_pending_pdf"
  | "issued"
  | "paid_pending_pdf"
  | "paid"
  | "canceled";
export type PaymentMethod = "cash" | "bank";

export type ReleaseNoticeContent = {
  title: string;
  intro: string;
  sections: Array<{ title: string; text: string }>;
};
export type ReleaseNotice = {
  releaseId: string;
  firstSeenAt: string;
  expiresAt: string;
  dismissedAt: string | null;
  content: Record<string, ReleaseNoticeContent>;
};
export type ReleaseNoticeResult = { serverNow: string; notice: ReleaseNotice | null };

export type JournalLessonColumn = {
  date: string;
  sourceColumn: number;
};

export type JournalWarning = {
  code: string;
  sourceSheet: string;
  sourceRow?: number;
  sourceColumn?: number;
  rawValue?: string;
};

export type JournalStudent = {
  rawName: string;
  sourceRow: number;
  attendanceEntries: Array<JournalLessonColumn & { hours: number | null }>;
  totalHours: number;
  warnings: JournalWarning[];
};

export type JournalBlock = {
  sourceSheet: string;
  sourceStartRow: number;
  sourceLabel?: string;
  listedStudentCount?: number;
  lessonType: "group" | "individual" | "unknown";
  lessonColumns: JournalLessonColumn[];
  students: JournalStudent[];
  teacherHours: number;
  provisional: boolean;
  warnings: JournalWarning[];
};

export type JournalPreview = {
  teacherId: number;
  year: number;
  month: number;
  sourceFilename: string;
  sourceType?: "photo" | "xlsx";
  blocks: JournalBlock[];
  warnings: JournalWarning[];
  summary: {
    blockCount: number;
    groupBlocks: number;
    individualBlocks: number;
    studentRows: number;
    studentHours: number;
    teacherHours: number;
    provisional: boolean;
  };
};

export type JournalBlockKey = Pick<JournalBlock, "sourceSheet" | "sourceStartRow">;

export type JournalCourseContext = {
  courseId: number;
  name: string;
  courseActive: boolean;
  enrollmentActive: boolean;
};

export type JournalStudentCandidate = {
  id: number;
  displayName: string;
  isActive: boolean;
  teacherCourses: JournalCourseContext[];
};

export type JournalCourseCandidate = {
  id: number;
  name: string;
  type: JournalBlock["lessonType"];
  isActive: boolean;
  validEnrollments: number;
  belongsToTeacher: boolean;
};

export type JournalMatchWarning = {
  code: string;
  relatedBlocks?: JournalBlockKey[];
};

export type JournalParsingReview = {
  id: string;
  warning: JournalWarning;
  blocking: boolean;
  resolved: boolean;
  canAcknowledge: boolean;
  acknowledged: boolean;
};

export type JournalStudentMatch = {
  sourceRow: number;
  rawName: string;
  studentId?: number;
  displayName?: string;
  status: "matched" | "ambiguous" | "not_found" | "excluded";
  candidates: JournalStudentCandidate[];
  candidateCount: number;
  excluded: boolean;
  exclusionReason?: string;
  enrollment: {
    status: "valid" | "missing" | "inactive" | "incompatible" | "unresolved";
    enrollmentId?: number;
    billingMode?: BillingMode;
  };
  warnings: JournalMatchWarning[];
};

export type JournalBlockMatch = JournalBlockKey & {
  sourceLabel?: string;
  lessonType: JournalBlock["lessonType"];
  courseId?: number;
  courseStatus: "matched" | "ambiguous" | "no_compatible_course" | "excluded";
  candidates: JournalCourseCandidate[];
  students: JournalStudentMatch[];
  warnings: JournalMatchWarning[];
  parsingWarnings: JournalParsingReview[];
  ready: boolean;
  excluded: boolean;
};

export type JournalMatchingResult = {
  blocks: JournalBlockMatch[];
  parsingWarnings: JournalParsingReview[];
  summary: {
    matchedStudents: number;
    studentsRequiringReview: number;
    matchedBlocks: number;
    blocksRequiringCourseSelection: number;
    enrollmentIssues: number;
    parsingWarningsRequiringReview: number;
    excludedStudents: number;
    includedStudents: number;
    ready: boolean;
  };
};

export type JournalImportPreview = JournalPreview & { matching: JournalMatchingResult; sourceFingerprint: string };

// Undefined means use automatic suggestions; zero explicitly clears a selection.
export type JournalStudentDecision = {
  sourceRow: number;
  studentId?: number;
  excluded?: boolean;
  exclusionReason?: string;
};

export type JournalBlockDecision = JournalBlockKey & {
  courseId?: number;
  students?: JournalStudentDecision[];
};

export type JournalDecisions = {
  blocks: JournalBlockDecision[];
  acknowledgedWarnings: string[];
};

export type JournalPairKey = { studentId: number; courseId: number };
export type JournalPairDecision = JournalPairKey & {
  sourceKey: string;
  complete: boolean;
  overlapConfirmed: boolean;
  zeroConfirmed: boolean;
  subscriptionQuantity?: number;
  subscriptionConfirmed: boolean;
  excluded: boolean;
  exclusionReason?: string;
};
export type JournalPrepareRequest = {
  sourceFingerprint: string;
  decisions: JournalDecisions;
  expectedMatches: Array<JournalBlockKey & {
    courseId: number;
    students: Array<{ sourceRow: number; studentId: number; excluded: boolean }>;
  }>;
  pairs?: JournalPairDecision[];
  reviewedSnapshot?: string;
  priorConfirmedId?: string;
};
export type JournalPairReview = JournalPairKey & {
  sourceKey: string;
  studentName: string;
  courseName: string;
  lessonType: JournalBlock["lessonType"];
  enrollmentId: number;
  billingMode: BillingMode;
  sources: Array<JournalBlockKey & {
    sourceRow: number;
    sourceLabel?: string;
    rawName: string;
    lessonType: JournalBlock["lessonType"];
    entries: JournalStudent["attendanceEntries"];
  }>;
  importedHours: number;
  existingQuantity: number | null;
  finalQuantity: number | null;
  difference: number | null;
  status: string;
  invoiceStatus?: string;
  issues: string[];
  decision: JournalPairDecision;
};
export type JournalDraftLine = {
  enrollmentId: number; description: string; qty: number; unitPriceCents: number; amountCents: number;
};
export type JournalInvoiceReview = {
  studentId: number;
  studentName: string;
  invoiceId?: number;
  status?: string;
  action: string;
  beforeTotalCents: number | null;
  afterTotalCents: number | null;
  beforeLines: JournalDraftLine[];
  afterLines: JournalDraftLine[];
};
export type JournalImportCounts = {
  created: number; updated: number; unchanged: number; blocked: number; excluded: number; pending: number;
  excludedSourceRows: number;
  photoExcludedItems?: number;
  draftCreated: number; draftUpdated: number; draftRemoved: number; draftUnchanged: number; draftNoLines: number;
};
export type JournalApplyResult = {
  importId: string; year: number; month: number; summary: JournalImportCounts;
  provisionalTeacherHours: number; alreadyApplied: boolean;
};
export type JournalFinalReview = {
  importId?: string;
  snapshotToken: string;
  ready: boolean;
  stale: boolean;
  pairs: JournalPairReview[];
  invoices: JournalInvoiceReview[];
  summary: JournalImportCounts;
  provisionalTeacherHours: number;
  prior?: {
    importId: string;
    appliedAt?: string;
    sharedPhotos?: string[];
    pairs: Array<JournalPairKey & {
      studentName: string; courseName: string; appliedQuantity: number;
      currentQuantity: number | null; remains: boolean;
    }>;
  };
  priorRequired: boolean;
  alreadyApplied?: JournalApplyResult;
};

export type JournalStudentSearch = { candidates: JournalStudentCandidate[]; total: number };

export interface AppTransport {
  visitReleaseNotice(signal?: AbortSignal): Promise<ReleaseNoticeResult>;
  dismissReleaseNotice(releaseId: string, signal?: AbortSignal): Promise<void>;
  bootstrap(): Promise<BootstrapResult>;
  getSession(): Promise<SessionInfo>;
  login(username: string, password: string, rememberMe: boolean): Promise<SessionInfo>;
  logout(): Promise<void>;
  getLocale(): Promise<string>;
  setLocale(locale: string): Promise<void>;
  createBackup(): Promise<BackupResult>;
  listUsers(): Promise<UserDTO[]>;
  createUser(username: string, password: string, role: string): Promise<UserDTO>;
  updateUser(id: number, username: string, role: string, isActive: boolean): Promise<UserDTO>;
  deleteUser(id: number): Promise<void>;
  setUserPassword(id: number, password: string): Promise<void>;
  setUserActive(id: number, active: boolean): Promise<UserDTO>;

  listStudents(q: string, includeInactive: boolean): Promise<StudentDTO[]>;
  getStudent(id: number): Promise<StudentDTO>;
  checkStudentDuplicates(
    fullName: string,
    personalCode: string,
    phone: string,
    email: string
  ): Promise<StudentDuplicateCheckResult>;
  createStudent(
    fullName: string,
    personalCode: string,
    phone: string,
    email: string,
    note: string,
    isMinor: boolean,
    payerName: string,
    payerRole: string
  ): Promise<StudentDTO>;
  createStudentWithEnrollment(
    student: StudentCreateInput,
    enrollment?: EnrollmentCreateInput
  ): Promise<StudentOnboardingResult>;
  createStudentWithEnrollments(
    student: StudentCreateInput,
    enrollments: EnrollmentCreateInput[]
  ): Promise<StudentOnboardingResult>;
  updateStudent(
    id: number,
    version: number,
    fullName: string,
    personalCode: string,
    phone: string,
    email: string,
    note: string,
    isMinor: boolean,
    payerName: string,
    payerRole: string
  ): Promise<StudentDTO>;
  setStudentActive(id: number, version: number, active: boolean): Promise<void>;
  deleteStudent(id: number, version: number): Promise<void>;

  listJournalHistory(filter: JournalHistoryFilter, signal?: AbortSignal): Promise<JournalHistoryList>;
  getJournalHistory(id: string, signal?: AbortSignal): Promise<JournalHistoryDetail>;

  listTeacherHours(year: number, month: number, signal?: AbortSignal): Promise<TeacherHoursList>;
  reviewTeacherHours(id: number, year: number, month: number, review: TeacherHoursRequest, signal?: AbortSignal): Promise<TeacherHoursReview>;
  confirmTeacherHours(id: number, year: number, month: number, review: TeacherHoursRequest, snapshotToken: string): Promise<MonthlyTeacherHours>;
  reopenTeacherHours(id: number, year: number, month: number, version: number): Promise<MonthlyTeacherHours>;
  updateTeacherRate(id: number, hourlyRateCents: number, expectedRateCents: number): Promise<{ hourlyRateCents: number }>;

  listTeachers(q: string): Promise<TeacherDTO[]>;
  createTeacher(fullName: string): Promise<TeacherDTO>;

  listCourses(q: string): Promise<CourseDTO[]>;
  getCourse(id: number): Promise<CourseDTO>;
  createCourse(
    name: string,
    teacherId: number | undefined,
    courseType: CourseType,
    lessonPrice: number,
    subscriptionPrice: number
  ): Promise<CourseDTO>;
  updateCourse(
    id: number,
    version: number,
    name: string,
    teacherId: number | undefined,
    courseType: CourseType,
    lessonPrice: number,
    subscriptionPrice: number
  ): Promise<CourseDTO>;
  deleteCourse(id: number, version: number): Promise<void>;

  listEnrollments(studentId?: number, courseId?: number, includeInactive?: boolean): Promise<EnrollmentDTO[]>;
  createEnrollment(
    studentId: number,
    courseId: number,
    billingMode: EnrollmentDTO["billingMode"],
    chargeMaterials: boolean,
    lessonPriceOverride: number,
    subscriptionLessonPrice: number,
    note: string
  ): Promise<EnrollmentDTO>;
  createEnrollmentsBulk(
    studentId: number,
    enrollments: EnrollmentCreateInput[]
  ): Promise<EnrollmentBulkCreateResult>;
  updateEnrollment(
    enrollmentId: number,
    version: number,
    billingMode: EnrollmentDTO["billingMode"],
    chargeMaterials: boolean,
    lessonPriceOverride: number,
    subscriptionLessonPrice: number,
    note: string
  ): Promise<EnrollmentDTO>;
  setEnrollmentActive(enrollmentId: number, version: number, active: boolean): Promise<void>;
  deleteEnrollment(enrollmentId: number, version: number): Promise<void>;

  recognizeJournalPhotos(files: File[], teacherId: number, year: number, month: number, signal?: AbortSignal): Promise<PhotoSession>;
  retryJournalPhoto(id: string, revision: number, file: File, signal?: AbortSignal): Promise<PhotoSession>;
  getJournalPhotoSession(id: string, signal?: AbortSignal): Promise<PhotoSession>;
  reviewJournalPhotos(id: string, review: PhotoReviewRequest, signal?: AbortSignal): Promise<PhotoSession>;
  cancelJournalPhotos(id: string): Promise<void>;
  rematchJournalPhotos(id: string, revision: number, decisions: JournalDecisions, signal?: AbortSignal): Promise<JournalMatchingResult>;
  prepareJournalPhotos(id: string, revision: number, review: JournalPrepareRequest, signal?: AbortSignal): Promise<JournalFinalReview>;
  previewJournalImport(file: File, teacherId: number, year: number, month: number, signal?: AbortSignal): Promise<JournalImportPreview>;
  prepareJournalImport(file: File, teacherId: number, year: number, month: number, review: JournalPrepareRequest, signal?: AbortSignal): Promise<JournalFinalReview>;
  applyJournalImport(importId: string, confirmed: boolean): Promise<JournalApplyResult>;
  rematchJournalImport(preview: JournalPreview, decisions: JournalDecisions, signal?: AbortSignal): Promise<JournalMatchingResult>;
  searchJournalStudents(teacherId: number, query: string, offset: number, signal?: AbortSignal): Promise<JournalStudentSearch>;
  fetchAttendanceRows(year: number, month: number, courseId?: number): Promise<Row[]>;
  listCourseMonthSubscriptions(
    year: number,
    month: number,
    courseId?: number
  ): Promise<CourseMonthSubscriptionDTO[]>;
  saveCourseMonthSubscriptionLessons(
    courseId: number,
    year: number,
    month: number,
    lessonsHeld: number
  ): Promise<CourseMonthSubscriptionDTO>;
  saveAttendanceHours(
    studentId: number,
    courseId: number,
    year: number,
    month: number,
    hours: number
  ): Promise<void>;
  addAttendanceHours(year: number, month: number, courseId?: number): Promise<number>;

  studentInvoices(studentId: number): Promise<InvoiceListItem[]>;
  monthPayments(year: number, month: number): Promise<PaymentReceiptDTO[]>;
  listInvoices(year: number, month: number, status: string): Promise<InvoiceListItem[]>;
  getInvoice(id: number): Promise<InvoiceDTO>;
  generateDrafts(year: number, month: number): Promise<GenerateResult>;
  deleteDraft(id: number, version: number): Promise<void>;
  reopenToDraft(id: number, version: number): Promise<ReopenDraftResult>;
  issueInvoice(id: number, version: number): Promise<IssueResult>;
  issueAllInvoices(year: number, month: number): Promise<IssueAllResult>;
  rebuildStudentDraft(studentId: number, year: number, month: number): Promise<GenerateResult>;
  ensurePdf(invoiceId: number): Promise<EnsurePdfResult>;
  ensureAllPdfs(year: number, month: number): Promise<EnsureAllPDFsResult>;
  hasPdf(invoiceId: number): Promise<boolean>;
  previewInvoiceEmail(invoiceId: number): Promise<InvoiceEmailPreviewResult>;
  sendInvoiceEmail(
    invoiceId: number,
    payload: Pick<InvoiceEmailPreviewResult, "to" | "subject" | "body">
  ): Promise<InvoiceEmailSendResult>;
  listInvoiceArchive(): Promise<InvoiceArchiveResult>;
  getInvoiceEmailSettings(): Promise<InvoiceEmailSettingsDTO>;
  saveInvoiceEmailSettings(
    payload: Pick<InvoiceEmailSettingsDTO, "subjectTemplate" | "bodyTemplate" | "replyTo">
  ): Promise<InvoiceEmailSettingsDTO>;

  createPayment(
    studentId: number,
    invoiceId: number | undefined,
    amount: number,
    method: PaymentMethod,
    paidAt: string,
    note: string,
    operationId: string
  ): Promise<PaymentDTO>;
  deletePayment(paymentId: number): Promise<void>;
  deletePaymentReceipt(receiptId: number): Promise<void>;
  listDebtors(): Promise<DebtorDTO[]>;
  invoiceSummary(invoiceId: number): Promise<InvoiceSummaryDTO>;
  studentDebtDetails(studentId: number): Promise<DebtInvoiceDTO[]>;
  studentBalance(studentId: number): Promise<BalanceDTO>;
  paymentListForStudent(studentId: number): Promise<PaymentReceiptDTO[]>;
  listAuditLogs(filters: {
    q?: string;
    actorLabel?: string;
    entityType?: string;
    action?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  }): Promise<AuditLogListResult>;

  loadMonthOverview(year: number, month: number): Promise<MonthOverviewDTO>;
  loadRecentPayments(limit?: number): Promise<PaymentReceiptDTO[]>;
}
