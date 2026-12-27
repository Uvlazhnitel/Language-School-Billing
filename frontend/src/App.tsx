import { ControlIcon, type ControlIconName } from "./components/ControlIcon";
import { TableSortProvider } from "./components/TableSortProvider";
import { useEffect, useLayoutEffect, useMemo, useState, useCallback, useRef, lazy, Suspense } from "react";
import "./App.css";
import "./workspace.css";
import "./controls.css";
import type { DebtorActivityFilter } from "./lib/debtorFilters";
import { newPaymentSubmission, submitPayment } from "./lib/paymentSubmission";

import { useAttendanceController } from "./hooks/app/useAttendanceController";

import {
  listInvoices,
  getInvoice,
  genDrafts,
  issueOne,
  reopenToDraft,
  ensurePdf,
  ensureAllPdfs,
  previewInvoiceEmail,
  sendInvoiceEmail,
  EnsureAllPDFsResult,
  InvoiceEmailPreviewResult,
  InvoiceListItemView,
  InvoiceDTO,
} from "./lib/invoices";
import { buildIssueFeedback } from "./lib/invoiceIssueFeedback";
import { canPayInvoice, getInvoiceMenuActions, getInvoiceRowActions } from "./lib/invoiceUi";

import {
  listStudents,
  getStudent,
  checkStudentDuplicates,
  createStudentWithEnrollments,
  updateStudent,
  setStudentActive,
  deleteStudent,
  StudentDTO,
  StudentDuplicateCheckResult,
  type EnrollmentCreateInput,
} from "./lib/students";

import { listCourses, createCourse, updateCourse, deleteCourse, CourseDTO } from "./lib/courses";
import { listTeachers, createTeacher, TeacherDTO } from "./lib/teachers";
import { BillingModePerLesson } from "./lib/constants";

import {
  listEnrollments,
  createEnrollment,
  createEnrollmentsBulk,
  updateEnrollment,
  setEnrollmentActive,
  EnrollmentDTO,
} from "./lib/enrollments";
import {
  buildOnboardingEnrollmentInputs,
  changeOnboardingBillingMode,
  createEmptyOnboardingEnrollmentRow,
  selectOnboardingCourse,
  type StudentOnboardingEnrollmentRowPatch,
} from "./lib/studentOnboarding";

import {
  listDebtors,
  DebtorDTO,
  createPayment,
  deletePayment,
  invoiceSummary,
  InvoiceSummaryDTO,
  studentDebtDetails,
  DebtInvoiceDTO,
  studentBalance,
  BalanceDTO,
  paymentListForStudent,
  PaymentReceiptDTO,
} from "./lib/payments";
import {
  loadMonthOverview,
  loadRecentPayments,
  MonthOverviewDTO,
} from "./lib/dashboard";
import { AuditLogItem, listAuditLogs } from "./lib/audit";
import { isConflictError } from "./lib/api/shared";
import { ReleaseNoticeModal } from "./components/modals/ReleaseNoticeModal";
import { useReleaseNoticeController } from "./hooks/app/useReleaseNoticeController";
import { AppShell, type AppTab } from "./components/AppShell";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { LoginScreen } from "./components/LoginScreen";
import { NotificationToast } from "./components/NotificationToast";
import { DebtDetailsModal } from "./components/modals/DebtDetailsModal";
import { InvoiceDetailsModal } from "./components/modals/InvoiceDetailsModal";
import { InvoiceEnsureAllPDFsModal } from "./components/modals/InvoiceEnsureAllPDFsModal";
import { InvoiceEmailModal } from "./components/modals/InvoiceEmailModal";
import { PaymentModal } from "./components/modals/PaymentModal";
import { StudentDetailPanel } from "./components/StudentDetailPanel";
import { PaymentsScreen } from "./screens/PaymentsScreen";
import { getTransport } from "./lib/api";
import { calendarDate, currentCalendarMonth, type CalendarMonth } from "./lib/calendarDate";
import { useConfirmDialog } from "./hooks/useConfirmDialog";
import { useNotifications } from "./hooks/useNotifications";
import { createTranslator, getMonthNames } from "./lib/i18n";
import {
  applyStudentListControls,
  type StudentAgeFilter,
  type StudentBalanceFilter,
  type StudentDebtFilter,
  type StudentSortOption,
  type StudentStatusFilter,
} from "./lib/studentListControls";
import {
  AppTabId,
  billingModeLabel,
  buildDebtReminderMessage,
  copyTextToClipboard,
  courseTypeLabel,
  decimalOrZero,
  formatHoursValue,
  invoiceStatusLabel,
  normalizeMoneyInput,
  payerRoleLabel,
  payerRoleOptions,
  paymentMethodLabel,
} from "./lib/appUi";
import { validatePersonName, validateStudentForm } from "./lib/inputValidation";
import { buildNextStudentDraft } from "./lib/studentFormState";
import { defaultLessonPriceForCourseType } from "./lib/courseDefaults";
import { enrollmentPriceUpdateValues } from "./lib/enrollmentPrice";

const staleRevisionMessage = "record was changed or deleted by another user";
type StudentCreateFlow = "save" | "save_and_add_another";

function isStaleRevisionError(error: unknown): boolean {
  const message = String(
    (error as { message?: string } | undefined)?.message ?? error ?? ""
  ).toLowerCase();
  return (
    (isConflictError(error) || message.includes("conflict")) &&
    message.includes(staleRevisionMessage)
  );
}
import { AttendanceScreen, type AttendanceFocusTarget } from "./screens/AttendanceScreen";
import { AuditScreen } from "./screens/AuditScreen";
import { CoursesScreen } from "./screens/CoursesScreen";
import { DashboardScreen } from "./screens/DashboardScreen";
import { DebtorsScreen } from "./screens/DebtorsScreen";
import { EnrollmentsScreen } from "./screens/EnrollmentsScreen";
import { InvoicesScreen } from "./screens/InvoicesScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { StudentsScreen } from "./screens/StudentsScreen";
import { useAuthController } from "./hooks/app/useAuthController";
import { useSettingsController } from "./hooks/app/useSettingsController";

const TeacherHoursScreen = lazy(() => import("./screens/TeacherHoursScreen").then((module) => ({ default: module.TeacherHoursScreen })));

type Tab = AppTabId;
type InvoiceMenuTarget = { kind: "row" | "modal"; invoiceId: number };
type InvoiceMenuPosition = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUpward: boolean;
};

const invoiceMenuIcons: Record<string, ControlIconName> = {
  open: "open",
  downloadPdf: "download",
  recordPayment: "finance",
  reopenDraft: "reopen",
};

function auditActionLabel(action: string): string {
  return action.replaceAll("_", " ").replaceAll(".", " ");
}

export default function App() {
  const now = new Date();
  const [tab, setTab] = useState<Tab>("dashboard");
  const { message, showMessage, clearMessage } = useNotifications();
  const { confirmDialog, showConfirm, handleConfirmYes, handleConfirmNo } = useConfirmDialog();
  const {
    appReady,
    authLoading,
    authRequired,
    isAuthenticated,
    currentSessionUser,
    sessionCapabilities,
    loginUsername,
    loginPassword,
    loginRememberMe,
    loginPending,
    loginError,
    sessionExpired,
    uiLocale,
    setUiLocale,
    setLoginUsername,
    setLoginPassword,
    setLoginRememberMe,
    handleLogin,
    handleLogout,
  } = useAuthController({ showMessage });

  const t = useMemo(() => createTranslator(uiLocale), [uiLocale]);
  useEffect(() => {
    document.documentElement.lang = uiLocale;
  }, [uiLocale]);
  const releaseNotice = useReleaseNoticeController(
    currentSessionUser?.id, appReady && isAuthenticated
  );
  const releaseContent =
    releaseNotice.snapshot.notice?.content[uiLocale] ??
    releaseNotice.snapshot.notice?.content["lv-LV"] ??
    releaseNotice.snapshot.notice?.content["en-US"];
  const uiMonths = useMemo(() => getMonthNames(uiLocale), [uiLocale]);
  const currency = useMemo(
    () => new Intl.NumberFormat(uiLocale, { style: "currency", currency: "EUR" }),
    [uiLocale]
  );
  const formatEUR = useCallback((value: number) => currency.format(value), [currency]);
  const canManageUsers = Boolean(sessionCapabilities.manageUsers);
  const canManageSettings = Boolean(sessionCapabilities.manageSettings);
  const canCreateBackups = Boolean(sessionCapabilities.backups);
  const canViewInvoiceArchive = Boolean(sessionCapabilities.invoiceArchive);
  const canDeleteStudents = Boolean(sessionCapabilities.deleteStudents);
  const canDeleteCourses = Boolean(sessionCapabilities.deleteCourses);
  const canDeletePayments = Boolean(sessionCapabilities.deletePayments);
  const canViewAuditLog = Boolean(sessionCapabilities.viewAuditLog);
  const {
    creatingBackup,
    invoiceArchive,
    invoiceArchiveLoading,
    invoiceEmailSettings,
    invoiceEmailSettingsLoading,
    savingInvoiceEmailSettings,
    invoiceEmailSubjectTemplate,
    invoiceEmailBodyTemplate,
    invoiceEmailReplyTo,
    users,
    usersLoading,
    creatingUser,
    newUserUsername,
    newUserPassword,
    newUserRole,
    userDrafts,
    userPasswordDrafts,
    setInvoiceEmailSubjectTemplate,
    setInvoiceEmailBodyTemplate,
    setInvoiceEmailReplyTo,
    setNewUserUsername,
    setNewUserPassword,
    setNewUserRole,
    setUserDrafts,
    setUserPasswordDrafts,
    createManualBackup,
    loadInvoiceArchive,
    loadUsers,
    handleCreateUser,
    handleSaveUser,
    handleDeleteUser,
    handleResetUserPassword,
    handleLocaleChange,
    handleSaveInvoiceEmailSettings,
    handleResetInvoiceEmailSettings,
  } = useSettingsController({
    appReady,
    isAuthenticated,
    tab,
    canManageUsers,
    canManageSettings,
    canCreateBackups,
    canViewInvoiceArchive,
    uiLocale,
    setUiLocale,
    showMessage,
    showConfirm,
    t,
  });

  const localizedPayerRoleLabel = useCallback(
    (relation: string) => payerRoleLabel(relation, t),
    [t]
  );
  const localizedCourseTypeLabel = useCallback((type: string) => courseTypeLabel(type, t), [t]);
  const localizedBillingModeLabel = useCallback((mode: string) => billingModeLabel(mode, t), [t]);
  const localizedPaymentMethodLabel = useCallback(
    (method: string) => paymentMethodLabel(method, t),
    [t]
  );
  const localizedInvoiceStatusLabel = useCallback(
    (status: string) => invoiceStatusLabel(status, t),
    [t]
  );
  const formatDateTime = useCallback(
    (value: string) => new Date(value).toLocaleString(uiLocale),
    [uiLocale]
  );

  // Shared month/year for Attendance + Invoices
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const currentMonthLabel = `${uiMonths[month - 1]} ${year}`;
  const [overview, setOverview] = useState<MonthOverviewDTO | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [recentPayments, setRecentPayments] = useState<PaymentReceiptDTO[]>([]);
  const [auditItems, setAuditItems] = useState<AuditLogItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditQ, setAuditQ] = useState("");
  const [auditActorFilter, setAuditActorFilter] = useState("");
  const [auditEntityTypeFilter, setAuditEntityTypeFilter] = useState("");
  const [auditActionFilter, setAuditActionFilter] = useState("");
  const [auditDateFrom, setAuditDateFrom] = useState("");
  const [auditDateTo, setAuditDateTo] = useState("");
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize] = useState(50);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditExpandedId, setAuditExpandedId] = useState<number | null>(null);
  const resetAuditFilters = useCallback(() => {
    setAuditQ("");
    setAuditActorFilter("");
    setAuditEntityTypeFilter("");
    setAuditActionFilter("");
    setAuditDateFrom("");
    setAuditDateTo("");
    setAuditPage(1);
  }, []);

  // ---------------- Students ----------------
  const [allStudents, setAllStudents] = useState<StudentDTO[]>([]);
  const [studentQ, setStudentQ] = useState("");
  const [studentStatusFilter, setStudentStatusFilter] = useState<StudentStatusFilter>("active");
  const [studentDebtFilter, setStudentDebtFilter] = useState<StudentDebtFilter>("all");
  const [studentBalanceFilter, setStudentBalanceFilter] = useState<StudentBalanceFilter>("all");
  const [studentAgeFilter, setStudentAgeFilter] = useState<StudentAgeFilter>("all");
  const [studentSortOption, setStudentSortOption] = useState<StudentSortOption>("created_desc");
  const [studentLoading, setStudentLoading] = useState(false);

  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentDTO | null>(null);
  const [sfName, setSfName] = useState("");
  const [sfPersonalCode, setSfPersonalCode] = useState("");
  const [sfPhone, setSfPhone] = useState("");
  const [sfEmail, setSfEmail] = useState("");
  const [sfNote, setSfNote] = useState("");
  const [sfIsMinor, setSfIsMinor] = useState(false);
  const [sfPayerName, setSfPayerName] = useState("");
  const [sfPayerRole, setSfPayerRole] = useState("");
  const [sfEnrollmentRows, setSfEnrollmentRows] = useState(() => [
    createEmptyOnboardingEnrollmentRow(),
  ]);
  const [studentDuplicateCheckResult, setStudentDuplicateCheckResult] =
    useState<StudentDuplicateCheckResult | null>(null);
  const [studentCreateFlow, setStudentCreateFlow] = useState<StudentCreateFlow>("save");

  // ---------------- Student Card ----------------
  const [studentCardOpen, setStudentCardOpen] = useState(false);
  const [studentCardPeriod, setStudentCardPeriod] = useState(() => currentCalendarMonth());
  const [openingStudentInvoicePayment, setOpeningStudentInvoicePayment] = useState(false);
  const studentInvoicePaymentRequest = useRef<symbol | null>(null);
  const [selectedStudentCard, setSelectedStudentCard] = useState<StudentDTO | null>(null);
  const [studentCardLoading, setStudentCardLoading] = useState(false);
  const [studentCardEnrollments, setStudentCardEnrollments] = useState<EnrollmentDTO[]>([]);
  const [studentCardBalance, setStudentCardBalance] = useState<BalanceDTO | null>(null);
  const [studentCardDebts, setStudentCardDebts] = useState<DebtInvoiceDTO[]>([]);
  const [studentCardPayments, setStudentCardPayments] = useState<PaymentReceiptDTO[]>([]);
  const [studentCardMonthInvoices, setStudentCardMonthInvoices] = useState<InvoiceListItemView[]>(
    []
  );
  const [studentCardDeletingPaymentId, setStudentCardDeletingPaymentId] = useState<string | null>(
    null
  );
  const [endingEnrollmentId, setEndingEnrollmentId] = useState<number | null>(null);
  const openedStudentId = useRef<number | null>(null);
  const cardRequest = useRef(0);
  const sourceScroll = useRef(0);
  const studentOrigin = useRef<{ tab: Tab; invoiceId?: number; debtor?: DebtorDTO }>({
    tab: "students",
  });
  const studentListRequest = useRef(0);
  const loadAllStudents = useCallback(async () => {
    const request = ++studentListRequest.current;
    setStudentLoading(true);
    try {
      const data = await listStudents("", true);
      if (request === studentListRequest.current) setAllStudents(data);
      return data;
    } finally {
      if (request === studentListRequest.current) setStudentLoading(false);
    }
  }, []);
  useEffect(() => {
    if (appReady)
      void loadAllStudents().catch((error) =>
        showMessage(t("msg.errorGeneric", { message: String(error) }), "error")
      );
  }, [appReady, loadAllStudents, showMessage, t]);
  const studentList = useMemo(() => {
    const q = studentQ.trim().toLocaleLowerCase();
    return allStudents.filter((st) =>
      [st.fullName, st.phone, st.email].some((field) => field.toLocaleLowerCase().includes(q))
    );
  }, [allStudents, studentQ]);
  const resetStudentDuplicateCheck = useCallback(() => {
    setStudentDuplicateCheckResult(null);
  }, []);

  const resetStudentFilters = useCallback(() => {
    setStudentStatusFilter("active");
    setStudentDebtFilter("all");
    setStudentBalanceFilter("all");
    setStudentAgeFilter("all");
    setStudentSortOption("created_desc");
  }, []);

  const filteredStudentList = useMemo(
    () =>
      applyStudentListControls(studentList, {
        statusFilter: studentStatusFilter,
        debtFilter: studentDebtFilter,
        balanceFilter: studentBalanceFilter,
        ageFilter: studentAgeFilter,
        sortOption: studentSortOption,
      }),
    [
      studentAgeFilter,
      studentBalanceFilter,
      studentDebtFilter,
      studentList,
      studentSortOption,
      studentStatusFilter,
    ]
  );

  const hasActiveStudentFilters = useMemo(
    () =>
      studentStatusFilter !== "active" ||
      studentDebtFilter !== "all" ||
      studentBalanceFilter !== "all" ||
      studentAgeFilter !== "all" ||
      studentSortOption !== "created_desc",
    [
      studentAgeFilter,
      studentBalanceFilter,
      studentDebtFilter,
      studentSortOption,
      studentStatusFilter,
    ]
  );

  const dashboardRequest = useRef(0);
  const loadDashboard = useCallback(
    async (reportFailure = false) => {
      const request = ++dashboardRequest.current;
      setOverviewLoading(true);
      try {
        const [snapshot, payments, debtorsSnapshot] = await Promise.all([
          loadMonthOverview(year, month),
          loadRecentPayments(8),
          listDebtors(),
        ]);
        if (request !== dashboardRequest.current) return;
        setOverview(snapshot);
        setRecentPayments(payments);
        setDebtors(debtorsSnapshot);
      } catch (e: any) {
        if (request !== dashboardRequest.current) return;
        setOverview(null);
        if (reportFailure) throw e;
        showMessage(t("msg.dashboardLoadError", { message: String(e?.message ?? e) }), "error");
      } finally {
        if (request === dashboardRequest.current) setOverviewLoading(false);
      }
    },
    [month, showMessage, t, year]
  );

  useEffect(() => {
    if (!appReady) return;
    if (tab === "dashboard") {
      void loadDashboard();
    }
  }, [appReady, loadDashboard, tab]);

  const loadAuditLog = useCallback(async () => {
    if (!canViewAuditLog) return;
    setAuditLoading(true);
    try {
      const result = await listAuditLogs({
        q: auditQ,
        actorLabel: auditActorFilter,
        entityType: auditEntityTypeFilter,
        action: auditActionFilter,
        dateFrom: auditDateFrom,
        dateTo: auditDateTo,
        page: auditPage,
        pageSize: auditPageSize,
      });
      setAuditItems(result.items);
      setAuditTotal(result.total);
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    } finally {
      setAuditLoading(false);
    }
  }, [
    canViewAuditLog,
    auditQ,
    auditActorFilter,
    auditEntityTypeFilter,
    auditActionFilter,
    auditDateFrom,
    auditDateTo,
    auditPage,
    auditPageSize,
    showMessage,
    t,
  ]);

  useEffect(() => {
    if (!appReady || tab !== "audit") return;
    void loadAuditLog();
  }, [appReady, tab, loadAuditLog]);

  function openAddStudent() {
    resetStudentDuplicateCheck();
    setStudentCreateFlow("save");
    setEditingStudent(null);
    setSfName("");
    setSfPersonalCode("");
    setSfPhone("");
    setSfEmail("");
    setSfNote("");
    setSfIsMinor(false);
    setSfPayerName("");
    setSfPayerRole("");
    setSfEnrollmentRows([createEmptyOnboardingEnrollmentRow()]);
    setStudentModalOpen(true);
  }

  function openEditStudent(s: StudentDTO) {
    resetStudentDuplicateCheck();
    setStudentCreateFlow("save");
    setEditingStudent(s);
    setSfName(s.fullName);
    setSfPersonalCode(s.personalCode ?? "");
    setSfPhone(s.phone);
    setSfEmail(s.email);
    setSfNote(s.note);
    setSfIsMinor(s.isMinor);
    setSfPayerName(s.payerName ?? "");
    setSfPayerRole(s.payerRole ?? "");
    setSfEnrollmentRows([createEmptyOnboardingEnrollmentRow()]);
    setStudentModalOpen(true);
  }

  function updateStudentOnboardingRow(
    rowId: number,
    patch: StudentOnboardingEnrollmentRowPatch
  ) {
    resetStudentDuplicateCheck();
    setSfEnrollmentRows((rows) =>
      rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row))
    );
  }

  function handleStudentOnboardingCourseChange(rowId: number, courseId: number) {
    resetStudentDuplicateCheck();
    setSfEnrollmentRows((rows) =>
      rows.map((row) =>
        row.id === rowId ? selectOnboardingCourse(row, courseId, allCourses) : row
      )
    );
  }

  function handleStudentOnboardingModeChange(
    rowId: number,
    mode: EnrollmentDTO["billingMode"]
  ) {
    resetStudentDuplicateCheck();
    setSfEnrollmentRows((rows) =>
      rows.map((row) =>
        row.id === rowId ? changeOnboardingBillingMode(row, mode, allCourses) : row
      )
    );
  }

  function addStudentOnboardingRow() {
    resetStudentDuplicateCheck();
    setSfEnrollmentRows((rows) => {
      if (rows.length >= allCourses.length || rows.some((row) => row.courseId <= 0)) return rows;
      return [...rows, createEmptyOnboardingEnrollmentRow()];
    });
  }

  function removeStudentOnboardingRow(rowId: number) {
    resetStudentDuplicateCheck();
    setSfEnrollmentRows((rows) =>
      rows.length > 1 ? rows.filter((row) => row.id !== rowId) : rows
    );
  }

  function getStudentOnboardingEnrollmentInputs(): EnrollmentCreateInput[] | undefined {
    const result = buildOnboardingEnrollmentInputs(sfEnrollmentRows);
    if (result.errorKey) {
      showMessage(t(result.errorKey), "error");
      return undefined;
    }
    return result.inputs;
  }

  function resetStudentFieldsForNextEntry() {
    const nextDraft = buildNextStudentDraft(sfIsMinor);
    setSfName(nextDraft.name);
    setSfPersonalCode(nextDraft.personalCode);
    setSfPhone(nextDraft.phone);
    setSfEmail(nextDraft.email);
    setSfNote(nextDraft.note);
    setSfIsMinor(nextDraft.isMinor);
    setSfPayerName(nextDraft.payerName);
    setSfPayerRole(nextDraft.payerRole);
  }

  async function saveStudent(
    skipDuplicateCheck = false,
    createFlow: StudentCreateFlow = "save"
  ) {
    const validationError = validateStudentForm({
      fullName: sfName,
      personalCode: sfPersonalCode,
      phone: sfPhone,
      email: sfEmail,
      isMinor: sfIsMinor,
      payerName: sfPayerName,
      payerRole: sfPayerRole,
    });
    if (validationError) {
      showMessage(t(validationError), "error");
      return;
    }
    const onboardingEnrollments = editingStudent ? [] : getStudentOnboardingEnrollmentInputs();
    if (!editingStudent && !onboardingEnrollments) return;
    setStudentCreateFlow(createFlow);
    try {
      let savedStudent: StudentDTO;
      let savedEnrollments: EnrollmentDTO[] = [];
      if (editingStudent) {
        savedStudent = await updateStudent(
          editingStudent.id,
          editingStudent.version,
          sfName,
          sfPersonalCode,
          sfPhone,
          sfEmail,
          sfNote,
          sfIsMinor,
          sfPayerName,
          sfPayerRole
        );
      } else {
        if (!skipDuplicateCheck) {
          const duplicateResult = await checkStudentDuplicates(
            sfName,
            sfPersonalCode,
            sfPhone,
            sfEmail
          );
          if (duplicateResult.exactMatch || duplicateResult.possibleMatches.length > 0) {
            setStudentDuplicateCheckResult(duplicateResult);
            return;
          }
        }
        const onboardingResult = await createStudentWithEnrollments(
          {
            fullName: sfName,
            personalCode: sfPersonalCode,
            phone: sfPhone,
            email: sfEmail,
            note: sfNote,
            isMinor: sfIsMinor,
            payerName: sfPayerName,
            payerRole: sfPayerRole,
          },
          onboardingEnrollments ?? []
        );
        savedStudent = onboardingResult.student;
        savedEnrollments = onboardingResult.enrollments ??
          (onboardingResult.enrollment ? [onboardingResult.enrollment] : []);
      }
      resetStudentDuplicateCheck();
      if (!editingStudent) {
        // Make the newly created student immediately visible at the top of the workspace list.
        setStudentQ("");
        setStudentStatusFilter("active");
        setStudentDebtFilter("all");
        setStudentBalanceFilter("all");
        setStudentAgeFilter("all");
        setStudentSortOption("created_desc");
      }
      await loadAllStudents();
      if (!editingStudent && createFlow === "save_and_add_another") {
        resetStudentFieldsForNextEntry();
      } else if (!editingStudent && savedEnrollments.length > 0) {
        setStudentModalOpen(false);
        openAttendanceForStudentCourse(savedStudent.id, savedEnrollments[0].courseId);
      } else if (!editingStudent) {
        setStudentModalOpen(false);
        await openStudentCard(savedStudent);
      } else if (selectedStudentCard?.id === savedStudent.id) {
        setStudentModalOpen(false);
        setSelectedStudentCard(savedStudent);
        void refreshStudentCardData(savedStudent.id);
      } else {
        setStudentModalOpen(false);
      }
      showMessage(editingStudent ? t("msg.studentUpdated") : t("msg.studentCreated"));
    } catch (e: any) {
      if (isStaleRevisionError(e)) {
        showMessage(t("msg.recordConflict"), "error");
        return;
      }
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  async function toggleStudentActive(s: StudentDTO) {
    try {
      await setStudentActive(s.id, s.version, !s.isActive);
      await loadAllStudents();
      if (selectedStudentCard?.id === s.id) {
        const freshStudent = await getStudent(s.id);
        setSelectedStudentCard(freshStudent);
        void refreshStudentCardData(s.id);
      }
      showMessage(s.isActive ? t("msg.studentDeactivated") : t("msg.studentActivated"));
    } catch (e: any) {
      if (isStaleRevisionError(e)) {
        showMessage(t("msg.recordConflict"), "error");
        return;
      }
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  async function removeStudent(id: number) {
    showConfirm(t("msg.studentDeleteConfirm"), async () => {
      try {
        const currentStudent =
          studentList.find((item) => item.id === id) ?? allStudents.find((item) => item.id === id);
        if (!currentStudent) {
          throw new Error(t("msg.studentNotFound"));
        }
        await deleteStudent(id, currentStudent.version);
        if (openedStudentId.current === id) closeStudentCard();
        await loadAllStudents();
        showMessage(t("msg.studentDeleted"));
      } catch (e: any) {
        if (isStaleRevisionError(e)) {
          showMessage(t("msg.recordConflict"), "error");
          return;
        }
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      }
    });
  }

  const refreshStudentCardData = useCallback(
    async (studentId: number, reportFailure = false) => {
      if (openedStudentId.current !== studentId) return;
      const request = ++cardRequest.current;
      try {
        const api = await getTransport();
        const [enr, bal, debts, payments, invoices] = await Promise.all([
          listEnrollments(studentId, undefined, true),
          studentBalance(studentId),
          studentDebtDetails(studentId),
          paymentListForStudent(studentId),
          api.studentInvoices(studentId),
        ]);
        if (request !== cardRequest.current || openedStudentId.current !== studentId) return;
        setStudentCardEnrollments(enr);
        setStudentCardBalance(bal);
        setStudentCardDebts(debts);
        setStudentCardPayments(payments);
        setStudentCardMonthInvoices(invoices);
      } catch (error) {
        if (request === cardRequest.current && openedStudentId.current === studentId) {
          setStudentCardBalance(null);
          if (reportFailure) throw error;
          showMessage(t("msg.studentCardLoadError", { message: String(error) }), "error");
        }
      } finally {
        if (request === cardRequest.current) setStudentCardLoading(false);
      }
    },
    [showMessage, t]
  );

  function cancelStudentInvoicePaymentOpening() {
    studentInvoicePaymentRequest.current = null;
    setOpeningStudentInvoicePayment(false);
  }

  function changeStudentCardPeriod(period: CalendarMonth) {
    cancelStudentInvoicePaymentOpening();
    setStudentCardPeriod(period);
  }

  function navigateTab(next: Tab) {
    cancelStudentInvoicePaymentOpening();
    openedStudentId.current = null;
    setStudentCardOpen(false);
    setTab(next);
  }

  async function openStudentCard(student: StudentDTO, period = currentCalendarMonth()) {
    changeStudentCardPeriod(period);
    if (!studentCardOpen) sourceScroll.current = window.scrollY;
    if (!studentCardOpen)
      studentOrigin.current = {
        tab,
        invoiceId: invoiceDetailsOpen ? selectedInv?.id : undefined,
        debtor: debtDetailsOpen ? (selectedDebtor ?? undefined) : undefined,
      };
    openedStudentId.current = student.id;
    setInvoiceDetailsOpen(false);
    setDebtDetailsOpen(false);
    setSelectedStudentCard(student);
    setStudentCardBalance(null);
    setStudentCardEnrollments([]);
    setStudentCardLoading(true);
    setStudentCardOpen(true);
    window.scrollTo(0, 0);
    await refreshStudentCardData(student.id);
  }

  function closeStudentCard() {
    const origin = studentOrigin.current;
    navigateTab(origin.tab);
    requestAnimationFrame(() => window.scrollTo(0, sourceScroll.current));
    if (origin.invoiceId) void onOpenInvoice(origin.invoiceId);
    else if (origin.debtor) void openDebtDetails(origin.debtor);
  }

  async function openStudentCardById(id: number, period?: CalendarMonth) {
    try {
      const student = allStudents.find((s) => s.id === id) ?? (await getStudent(id));
      await openStudentCard(student, period);
    } catch (error) {
      showMessage(t("msg.studentCardLoadError", { message: String(error) }), "error");
    }
  }

  async function openExistingDuplicateStudent(studentId: number) {
    resetStudentDuplicateCheck();
    setStudentModalOpen(false);
    await openStudentCardById(studentId);
  }

  async function enrollExistingDuplicateStudent(student: StudentDTO) {
    const enrollmentInputs = getStudentOnboardingEnrollmentInputs();
    if (!enrollmentInputs || enrollmentInputs.length === 0) return;
    if (!student.isActive) {
      resetStudentDuplicateCheck();
      setStudentModalOpen(false);
      await openStudentCardById(student.id);
      showMessage(t("msg.inactiveStudentCannotEnroll"), "error");
      return;
    }

    try {
      const result = await createEnrollmentsBulk(student.id, enrollmentInputs);
      resetStudentDuplicateCheck();
      await loadAllStudents();
      if (studentCreateFlow === "save_and_add_another") {
        resetStudentFieldsForNextEntry();
        showMessage(
          t(
            result.enrollments.length > 0
              ? "msg.enrollmentsCreatedExisting"
              : "msg.studentAlreadyEnrolled"
          )
        );
        return;
      }
      setStudentModalOpen(false);
      openAttendanceForStudentCourse(student.id, enrollmentInputs[0].courseId);
      showMessage(
        t(
          result.enrollments.length > 0
            ? "msg.enrollmentsCreatedExisting"
            : "msg.studentAlreadyEnrolled"
        )
      );
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  async function resolveDebtReminderRecipient(studentId: number, studentName: string) {
    const student =
      selectedStudentCard?.id === studentId ? selectedStudentCard : await getStudent(studentId);
    if (!student.isMinor) return student.fullName;
    return student.payerName?.trim() || studentName;
  }

  async function copyStudentCardDebtMessage(locale: "ru" | "lv") {
    if (!selectedStudentCard || studentCardDebts.length === 0 || !studentCardBalance) return;
    try {
      const debtorLike: DebtorDTO = {
        isActive: selectedStudentCard.isActive,
        studentId: selectedStudentCard.id,
        studentName: selectedStudentCard.fullName,
        debt: studentCardBalance.debt,
        totalInvoiced: studentCardBalance.totalInvoiced,
        totalPaid: studentCardBalance.totalPaid,
      };
      const recipientName = await resolveDebtReminderRecipient(
        selectedStudentCard.id,
        selectedStudentCard.fullName
      );
      const text = buildDebtReminderMessage(locale, debtorLike, studentCardDebts, recipientName);
      await copyTextToClipboard(text);
      showMessage(locale === "ru" ? t("msg.debtReminderRuCopied") : t("msg.debtReminderLvCopied"));
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  function deleteStudentPayment(payment: PaymentReceiptDTO) {
    if (!selectedStudentCard) return;

    const amountLabel = formatEUR(payment.amount);
    const dateLabel = payment.paidAt.slice(0, 10);

    showConfirm(
      t(
        payment.receiptId !== undefined ? "paymentReceipt.deleteConfirm" : "msg.paymentDeleteConfirm",
        { amount: amountLabel, date: dateLabel }
      ),
      async () => {
        try {
          setStudentCardDeletingPaymentId(payment.id);
          await deletePayment(payment);
          await refreshFinance(selectedStudentCard.id);
          showMessage(t("msg.paymentDeleted"));
        } catch (e: any) {
          showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
        } finally {
          setStudentCardDeletingPaymentId(null);
        }
      }
    );
  }

  // ---------------- Courses ----------------
  const [allCourses, setAllCourses] = useState<CourseDTO[]>([]);
  const [courseQ, setCourseQ] = useState("");
  const [courseTypeFilter, setCourseTypeFilter] = useState<"" | "group" | "individual">("");
  const [courseTeacherFilter, setCourseTeacherFilter] = useState("all");
  const [coursePricingFilter, setCoursePricingFilter] = useState<
    "all" | "lesson" | "subscription" | "both" | "lesson_only" | "subscription_only"
  >("all");
  const [courseLoading, setCourseLoading] = useState(false);

  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseDTO | null>(null);
  const [savedCourse, setSavedCourse] = useState<CourseDTO | null>(null);
  const [cfName, setCfName] = useState("");
  const [cfTeacherId, setCfTeacherId] = useState<number | undefined>(undefined);
  const [cfTeacherSearch, setCfTeacherSearch] = useState("");
  const [cfTeacherPickerOpen, setCfTeacherPickerOpen] = useState(false);
  const [cfTeacherCreating, setCfTeacherCreating] = useState(false);
  const [allTeachers, setAllTeachers] = useState<TeacherDTO[]>([]);
  const cfTeacherComboRef = useRef<HTMLDivElement | null>(null);
  const [cfType, setCfType] = useState<"group" | "individual">("group");
  const [cfLessonPrice, setCfLessonPrice] = useState("0.00");
  const [cfSubscriptionPrice, setCfSubscriptionPrice] = useState("0.00");

  const handleCourseTypeChange = useCallback(
    (value: "group" | "individual") => {
      setCfType(value);
      if (!editingCourse) {
        setCfLessonPrice(defaultLessonPriceForCourseType(value));
      }
    },
    [editingCourse]
  );

  const handleCoursePriceChange = (value: string, setter: (value: string) => void) => {
    const next = normalizeMoneyInput(value);
    if (next !== null) setter(next);
  };

  const loadAllCourses = useCallback(async () => {
    const data = await listCourses("");
    setAllCourses(data);
    return data;
  }, []);

  const loadCourses = useCallback(async () => {
    setCourseLoading(true);
    try {
      return await loadAllCourses();
    } finally {
      setCourseLoading(false);
    }
  }, [loadAllCourses]);

  const loadAllTeachers = useCallback(async () => {
    const data = await listTeachers("");
    setAllTeachers(data);
    return data;
  }, []);

  useEffect(() => {
    if (!appReady) return;
    if (tab === "courses") loadCourses();
  }, [appReady, tab, loadCourses]);

  useEffect(() => {
    if (!appReady) return;
    void loadAllCourses();
  }, [appReady, loadAllCourses]);

  useEffect(() => {
    if (!appReady) return;
    void loadAllTeachers();
  }, [appReady, loadAllTeachers]);

  const selectedCourseTeacher = useMemo(
    () => allTeachers.find((t) => t.id === cfTeacherId) ?? null,
    [allTeachers, cfTeacherId]
  );

  const filteredTeachers = useMemo(() => {
    const q = cfTeacherSearch.trim().toLowerCase();
    if (!q) return allTeachers;
    return allTeachers.filter((t) => t.fullName.toLowerCase().includes(q));
  }, [allTeachers, cfTeacherSearch]);

  const exactTeacherMatch = useMemo(() => {
    const q = cfTeacherSearch.trim().toLowerCase();
    if (!q) return null;
    return allTeachers.find((t) => t.fullName.trim().toLowerCase() === q) ?? null;
  }, [allTeachers, cfTeacherSearch]);

  const courseTeacherOptions = useMemo(() => {
    const seen = new Map<number, string>();
    for (const course of allCourses) {
      if (!course.teacherId || !course.teacherName) continue;
      if (!seen.has(course.teacherId)) {
        seen.set(course.teacherId, course.teacherName);
      }
    }
    return Array.from(seen.entries())
      .map(([id, label]) => ({ value: String(id), label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [allCourses]);

  const courseList = useMemo(() => {
    const q = courseQ.trim().toLowerCase();
    return allCourses.filter((course) => {
      if (q) {
        const haystack = `${course.name} ${course.teacherName || ""}`.toLowerCase();
        if (!haystack.includes(q)) {
          return false;
        }
      }

      if (courseTypeFilter && course.type !== courseTypeFilter) {
        return false;
      }

      if (courseTeacherFilter === "none") {
        if (course.teacherId || course.teacherName?.trim()) {
          return false;
        }
      } else if (
        courseTeacherFilter !== "all" &&
        String(course.teacherId ?? "") !== courseTeacherFilter
      ) {
        return false;
      }

      const hasLessonPrice = course.lessonPrice > 0;
      const hasSubscriptionPrice = course.subscriptionPrice > 0;
      switch (coursePricingFilter) {
        case "lesson":
          if (!hasLessonPrice) return false;
          break;
        case "subscription":
          if (!hasSubscriptionPrice) return false;
          break;
        case "both":
          if (!hasLessonPrice || !hasSubscriptionPrice) return false;
          break;
        case "lesson_only":
          if (!hasLessonPrice || hasSubscriptionPrice) return false;
          break;
        case "subscription_only":
          if (!hasSubscriptionPrice || hasLessonPrice) return false;
          break;
      }

      return true;
    });
  }, [allCourses, coursePricingFilter, courseQ, courseTeacherFilter, courseTypeFilter]);

  const courseFiltersActive = Boolean(
    courseQ.trim() ||
    courseTypeFilter ||
    courseTeacherFilter !== "all" ||
    coursePricingFilter !== "all"
  );

  const clearCourseFilters = useCallback(() => {
    setCourseQ("");
    setCourseTypeFilter("");
    setCourseTeacherFilter("all");
    setCoursePricingFilter("all");
  }, []);

  useEffect(() => {
    if (!cfTeacherPickerOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!cfTeacherComboRef.current?.contains(event.target as Node)) {
        setCfTeacherPickerOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [cfTeacherPickerOpen]);

  function openAddCourse() {
    setEditingCourse(null);
    setCfName("");
    setCfTeacherId(undefined);
    setCfTeacherSearch("");
    setCfTeacherPickerOpen(false);
    setCfType("group");
    setCfLessonPrice(defaultLessonPriceForCourseType("group"));
    setCfSubscriptionPrice("");
    setCourseModalOpen(true);
  }

  function openEditCourse(c: CourseDTO) {
    setEditingCourse(c);
    setCfName(c.name);
    setCfTeacherId(c.teacherId);
    setCfTeacherSearch(c.teacherName);
    setCfTeacherPickerOpen(false);
    setCfType(c.type);
    setCfLessonPrice(c.lessonPrice.toFixed(2));
    setCfSubscriptionPrice(c.subscriptionPrice.toFixed(2));
    setCourseModalOpen(true);
  }

  async function addTeacherFromCourseForm() {
    const name = cfTeacherSearch.trim();
    if (!name) return;
    const validationError = validatePersonName(name, "teacher", true);
    if (validationError) {
      showMessage(t(validationError), "error");
      return;
    }

    try {
      setCfTeacherCreating(true);
      const created = await createTeacher(name);
      setAllTeachers((prev) => {
        const withoutSame = prev.filter((t) => t.id !== created.id);
        return [...withoutSame, created].sort((a, b) => a.fullName.localeCompare(b.fullName));
      });
      setCfTeacherId(created.id);
      setCfTeacherSearch(created.fullName);
      setCfTeacherPickerOpen(false);
      showMessage(t("msg.teacherAdded"));
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    } finally {
      setCfTeacherCreating(false);
    }
  }

  async function saveCourse() {
    const lessonPrice = decimalOrZero(cfLessonPrice);
    const subscriptionPrice = decimalOrZero(cfSubscriptionPrice);
    const trimmedTeacherSearch = cfTeacherSearch.trim();

    if (!cfName.trim()) {
      showMessage(t("msg.courseNameRequired"), "error");
      return;
    }
    if (lessonPrice < 0 || subscriptionPrice < 0) {
      showMessage(t("msg.coursePricesNonNegative"), "error");
      return;
    }

    let teacherId = cfTeacherId;
    if (!teacherId && exactTeacherMatch) {
      teacherId = exactTeacherMatch.id;
    }
    if (trimmedTeacherSearch && !teacherId) {
      showMessage(t("msg.courseTeacherRequired"), "error");
      return;
    }

    try {
      let saved: CourseDTO;
      if (editingCourse) {
        saved = await updateCourse(
          editingCourse.id,
          editingCourse.version,
          cfName,
          teacherId,
          cfType,
          lessonPrice,
          subscriptionPrice
        );
      } else {
        saved = await createCourse(cfName, teacherId, cfType, lessonPrice, subscriptionPrice);
      }

      setCourseModalOpen(false);
      await loadCourses();
      setSavedCourse(saved);
      showMessage(editingCourse ? t("msg.courseUpdated") : t("msg.courseCreated"));
    } catch (e: any) {
      if (isStaleRevisionError(e)) {
        showMessage(t("msg.recordConflict"), "error");
        return;
      }
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  async function removeCourse(id: number) {
    showConfirm(t("msg.courseDeleteConfirm"), async () => {
      try {
        const currentCourse =
          courseList.find((item) => item.id === id) ?? allCourses.find((item) => item.id === id);
        if (!currentCourse) {
          throw new Error(t("msg.courseNotFound"));
        }
        await deleteCourse(id, currentCourse.version);
        await loadCourses();
        showMessage(t("msg.courseDeleted"));
      } catch (e: any) {
        if (isStaleRevisionError(e)) {
          showMessage(t("msg.recordConflict"), "error");
          return;
        }
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      }
    });
  }

  // ---------------- Enrollments ----------------
  const [enrollments, setEnrollments] = useState<EnrollmentDTO[]>([]);
  const [enrStudentFilter, setEnrStudentFilter] = useState<number | undefined>(undefined);
  const [enrCourseFilter, setEnrCourseFilter] = useState<number | undefined>(undefined);
  const [enrLoading, setEnrLoading] = useState(false);
  const [courseRosterRevision, setCourseRosterRevision] = useState(0);

  const [enrModalOpen, setEnrModalOpen] = useState(false);
  const [editingEnr, setEditingEnr] = useState<EnrollmentDTO | null>(null);
  const [enrollmentStudentLocked, setEnrollmentStudentLocked] = useState(false);
  const [enrollmentCourseLocked, setEnrollmentCourseLocked] = useState(false);
  const [enrollmentOpenAttendanceAfterSave, setEnrollmentOpenAttendanceAfterSave] = useState(false);
  const [efStudentId, setEfStudentId] = useState<number>(0);
  const [efStudentSearch, setEfStudentSearch] = useState("");
  const [efStudentPickerOpen, setEfStudentPickerOpen] = useState(false);
  const efStudentComboRef = useRef<HTMLDivElement | null>(null);
  const [efCourseId, setEfCourseId] = useState<number>(0);
  const [efMode, setEfMode] = useState<"subscription" | "per_lesson">("per_lesson");
  const [efChargeMaterials, setEfChargeMaterials] = useState(true);
  const [efLessonPriceOverride, setEfLessonPriceOverride] = useState("0");
  const [efSubscriptionLessonPrice, setEfSubscriptionLessonPrice] = useState("0");
  const [efNote, setEfNote] = useState("");

  const activeStudents = useMemo(() => allStudents.filter((s) => s.isActive), [allStudents]);
  const selectedEnrollmentStudent = useMemo(
    () => allStudents.find((s) => s.id === efStudentId) ?? null,
    [allStudents, efStudentId]
  );
  const filteredEnrollmentStudents = useMemo(() => {
    const q = efStudentSearch.trim().toLowerCase();
    if (!q) return activeStudents;
    return activeStudents.filter((s) => {
      const haystack = `${s.fullName} ${s.phone} ${s.email}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [activeStudents, efStudentSearch]);

  useEffect(() => {
    if (!efStudentPickerOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!efStudentComboRef.current?.contains(event.target as Node)) {
        setEfStudentPickerOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [efStudentPickerOpen]);

  const selectedEnrollmentCourse = useMemo(
    () => allCourses.find((course) => course.id === efCourseId) ?? null,
    [allCourses, efCourseId]
  );
  const enrollmentCourseOptions = useMemo(() => {
    if (!enrollmentStudentLocked || editingEnr || selectedStudentCard?.id !== efStudentId) {
      return allCourses;
    }
    const enrolledCourseIds = new Set(
      studentCardEnrollments
        .filter((e) => e.isActive !== false)
        .map((enrollment) => enrollment.courseId)
    );
    return allCourses.filter((course) => !enrolledCourseIds.has(course.id));
  }, [
    allCourses,
    editingEnr,
    efStudentId,
    enrollmentStudentLocked,
    selectedStudentCard?.id,
    studentCardEnrollments,
  ]);

  const loadEnrollments = useCallback(async () => {
    setEnrLoading(true);
    try {
      await Promise.all([
        allStudents.length === 0 ? loadAllStudents() : Promise.resolve(),
        allCourses.length === 0 ? loadAllCourses() : Promise.resolve(),
      ]);
      const data = await listEnrollments(enrStudentFilter, enrCourseFilter);
      setEnrollments(data);
    } finally {
      setEnrLoading(false);
    }
  }, [
    enrStudentFilter,
    enrCourseFilter,
    allStudents.length,
    allCourses.length,
    loadAllStudents,
    loadAllCourses,
  ]);

  useEffect(() => {
    if (tab === "enrollments") void loadEnrollments();
  }, [tab, loadEnrollments]);

  function openAddEnrollment(course?: CourseDTO) {
    if (activeStudents.length === 0) {
      showMessage(t("msg.noActiveStudents"), "error");
      if (!course) navigateTab("students");
      return;
    }
    const initialCourse = course ?? allCourses.find((c) => c.id === enrCourseFilter) ?? allCourses[0];
    if (!initialCourse) {
      showMessage(t("msg.noAvailableCourses"), "error");
      navigateTab("courses");
      return;
    }

    setEditingEnr(null);
    setEnrollmentStudentLocked(false);
    setEnrollmentCourseLocked(Boolean(course));
    setEnrollmentOpenAttendanceAfterSave(false);
    setEfStudentId(0);
    setEfStudentSearch("");
    setEfStudentPickerOpen(false);
    setEfCourseId(initialCourse.id);
    setEfMode("per_lesson");
    setEfChargeMaterials(true);
    setEfLessonPriceOverride(String(initialCourse.lessonPrice));
    setEfSubscriptionLessonPrice(String(initialCourse.subscriptionPrice));
    setEfNote("");
    setEnrModalOpen(true);
  }

  function openAddEnrollmentForStudent(student: StudentDTO) {
    if (!student.isActive) {
      showMessage(t("msg.inactiveStudentCannotEnroll"), "error");
      return;
    }
    if (allCourses.length === 0) {
      showMessage(t("msg.noAvailableCourses"), "error");
      navigateTab("courses");
      return;
    }

    const enrolledCourseIds = new Set(
      selectedStudentCard?.id === student.id
        ? studentCardEnrollments
            .filter((e) => e.isActive !== false)
            .map((enrollment) => enrollment.courseId)
        : []
    );
    const availableCourses = allCourses.filter((course) => !enrolledCourseIds.has(course.id));
    if (availableCourses.length === 0) {
      showMessage(t("msg.studentEnrolledInAllCourses"), "error");
      return;
    }

    const initialCourse = availableCourses[0];
    setEditingEnr(null);
    setEnrollmentStudentLocked(true);
    setEnrollmentCourseLocked(false);
    setEnrollmentOpenAttendanceAfterSave(true);
    setEfStudentId(student.id);
    setEfStudentSearch(student.fullName);
    setEfStudentPickerOpen(false);
    setEfCourseId(initialCourse.id);
    setEfMode(BillingModePerLesson);
    setEfChargeMaterials(true);
    setEfLessonPriceOverride(String(initialCourse.lessonPrice ?? 0));
    setEfSubscriptionLessonPrice(String(initialCourse.subscriptionPrice ?? 0));
    setEfNote("");

    setEnrModalOpen(true);
  }

  function openEditEnrollment(e: EnrollmentDTO) {
    setEditingEnr(e);
    setEnrollmentStudentLocked(true);
    setEnrollmentCourseLocked(false);
    setEnrollmentOpenAttendanceAfterSave(false);
    setEfStudentId(e.studentId);
    setEfStudentSearch(e.studentName);
    setEfStudentPickerOpen(false);
    setEfCourseId(e.courseId);
    setEfMode(e.billingMode);
    setEfChargeMaterials(e.chargeMaterials);
    setEfLessonPriceOverride(String(e.lessonPriceOverride));
    setEfSubscriptionLessonPrice(String(e.subscriptionLessonPrice));
    setEfNote(e.note);
    setEnrModalOpen(true);
  }

  function handleEnrollmentCourseIdChange(value: number) {
    setEfCourseId(value);
    const course = allCourses.find((item) => item.id === value);
    if (course && efMode === "per_lesson") {
      setEfLessonPriceOverride(String(course.lessonPrice ?? 0));
    }
    if (course && efMode === "subscription") {
      setEfSubscriptionLessonPrice(String(course.subscriptionPrice ?? 0));
    }
  }

  function handleEnrollmentModeChange(value: "per_lesson" | "subscription") {
    setEfMode(value);
    if (
      value === "per_lesson" &&
      (efLessonPriceOverride.trim() === "" || Number(efLessonPriceOverride) === 0)
    ) {
      setEfLessonPriceOverride(String(selectedEnrollmentCourse?.lessonPrice ?? 0));
    }
    if (
      value === "subscription" &&
      (efSubscriptionLessonPrice.trim() === "" || Number(efSubscriptionLessonPrice) === 0)
    ) {
      setEfSubscriptionLessonPrice(String(selectedEnrollmentCourse?.subscriptionPrice ?? 0));
    }
  }

  async function saveEnrollment() {
    const lessonPriceOverrideValue =
      efLessonPriceOverride.trim() === "" ? 0 : Number(efLessonPriceOverride);
    const subscriptionLessonPriceValue =
      efSubscriptionLessonPrice.trim() === "" ? 0 : Number(efSubscriptionLessonPrice);

    if (efStudentId <= 0 || efCourseId <= 0) {
      showMessage(t("msg.chooseStudentAndCourse"), "error");
      return;
    }
    if (!Number.isFinite(lessonPriceOverrideValue) || lessonPriceOverrideValue < 0) {
      showMessage(t("msg.lessonPriceOverrideRange"), "error");
      return;
    }
    if (!Number.isFinite(subscriptionLessonPriceValue) || subscriptionLessonPriceValue < 0) {
      showMessage(t("msg.subscriptionLessonPriceRange"), "error");
      return;
    }

    try {
      let result: EnrollmentDTO;
      if (editingEnr) {
        result = await updateEnrollment(
          editingEnr.id,
          editingEnr.version,
          efMode,
          efChargeMaterials,
          efMode === "per_lesson" ? lessonPriceOverrideValue : 0,
          efMode === "subscription" ? subscriptionLessonPriceValue : 0,
          efNote
        );
        showMessage(t("msg.enrollmentUpdated"));
      } else {
        result = await createEnrollment(
          efStudentId,
          efCourseId,
          efMode,
          efChargeMaterials,
          efMode === "per_lesson" ? lessonPriceOverrideValue : 0,
          efMode === "subscription" ? subscriptionLessonPriceValue : 0,
          efNote
        );

        const matchesFilters =
          enrollmentCourseLocked ||
          ((enrStudentFilter === undefined || enrStudentFilter === result.studentId) &&
            (enrCourseFilter === undefined || enrCourseFilter === result.courseId));

        if (matchesFilters) {
          showMessage(
            t("msg.enrollmentCreated", {
              student: result.studentName,
              course: result.courseName,
            })
          );
        } else {
          showMessage(
            t("msg.enrollmentCreatedFiltered", {
              student: result.studentName,
              course: result.courseName,
            })
          );
        }
      }

      setEnrModalOpen(false);
      setCourseRosterRevision((revision) => revision + 1);
      const shouldRefreshStudentCard =
        selectedStudentCard?.id === result.studentId && (tab === "students" || studentCardOpen);
      await Promise.all([
        tab === "courses" ? Promise.resolve() : loadEnrollments(),
        loadInvoices({ syncDrafts: false }),
        loadAllStudents(),
        loadDebtors(),
        shouldRefreshStudentCard ? refreshStudentCardData(result.studentId) : Promise.resolve(),
      ]);
      const shouldOpenAttendance = !editingEnr && enrollmentOpenAttendanceAfterSave;
      setEnrollmentStudentLocked(false);
      setEnrollmentCourseLocked(false);
      setEnrollmentOpenAttendanceAfterSave(false);
      if (shouldOpenAttendance) {
        openAttendanceForStudentCourse(result.studentId, result.courseId);
      }
    } catch (e: any) {
      if (isStaleRevisionError(e)) {
        if (tab === "courses") setCourseRosterRevision((revision) => revision + 1);
        showMessage(t("msg.recordConflict"), "error");
        return;
      }
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  async function updateEnrollmentPriceFromStudentCard(
    enrollment: EnrollmentDTO,
    price: number
  ): Promise<boolean> {
    if (!Number.isFinite(price) || price < 0) {
      showMessage(t("msg.lessonPriceOverrideRange"), "error");
      return false;
    }

    try {
      const values = enrollmentPriceUpdateValues(enrollment, price);
      const result = await updateEnrollment(
        enrollment.id,
        enrollment.version,
        values.billingMode,
        values.chargeMaterials,
        values.lessonPriceOverride,
        values.subscriptionLessonPrice,
        values.note
      );
      await Promise.all([
        loadEnrollments(),
        loadInvoices({ syncDrafts: false }),
        loadAllStudents(),
        loadDebtors(),
        refreshStudentCardData(result.studentId),
      ]);
      showMessage(t("msg.enrollmentPriceUpdated"));
      return true;
    } catch (e: any) {
      if (isStaleRevisionError(e)) {
        await Promise.all([loadEnrollments(), refreshStudentCardData(enrollment.studentId)]);
        showMessage(t("msg.recordConflict"), "error");
        return false;
      }
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      return false;
    }
  }

  function endEnrollmentFromStudentCard(enrollment: EnrollmentDTO) {
    showConfirm(
      t("msg.enrollmentEndConfirm", { course: enrollment.courseName }),
      async () => {
        if (endingEnrollmentId !== null) return;
        setEndingEnrollmentId(enrollment.id);
        try {
          await setEnrollmentActive(enrollment.id, enrollment.version, false);
          await Promise.all([
            refreshStudentCardData(enrollment.studentId),
            loadEnrollments(),
            loadAttendance(),
            loadInvoices({ syncDrafts: false }),
            loadDashboard(),
          ]);
          showMessage(t("msg.enrollmentEnded"));
        } catch (e: any) {
          if (isStaleRevisionError(e)) {
            await Promise.all([
              refreshStudentCardData(enrollment.studentId),
              loadEnrollments(),
              loadAttendance(),
            ]);
            showMessage(t("msg.recordConflict"), "error");
            return;
          }
          showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
        } finally {
          setEndingEnrollmentId(null);
        }
      },
      t("button.endEnrollment"),
      "primary"
    );
  }

  // ---------------- Attendance ----------------
  const attendance = useAttendanceController(year, month, appReady && tab === "attendance", t);
  const loadAttendance = attendance.reload;
  const ensureStudentsLoaded = useCallback(async () => {
    if (allStudents.length === 0) await loadAllStudents();
  }, [allStudents.length, loadAllStudents]);
  const [attendanceFocusTarget, setAttendanceFocusTarget] = useState<AttendanceFocusTarget | null>(null);
  function openAttendanceForStudentCourse(studentId: number, courseId: number) {
    void attendance.editor.guard(() => {
      setAttendanceFocusTarget({ studentId, courseId });
      navigateTab("attendance");
    });
  }
  const studentIndex = useMemo(
    () => new Map(allStudents.map(student => [student.id, student])), [allStudents]
  );
  const attendancePhones = useMemo(
    () => new Map(allStudents.map(student => [student.id, student.phone ?? ""])), [allStudents]
  );
  useEffect(() => {
    if (appReady && tab === "attendance" && allStudents.length === 0) void loadAllStudents();
  }, [appReady, tab, allStudents.length, loadAllStudents]);
  const navigateFromAttendance = (action: () => unknown) => {
    if (tab === "attendance") void attendance.editor.guard(action);
    else void action();
  };

  // ---------------- Invoices ----------------
  const [invStatus, setInvStatus] = useState<string>("all");
  const [invItems, setInvItems] = useState<InvoiceListItemView[]>([]);
  const [selectedInv, setSelectedInv] = useState<InvoiceDTO | null>(null);
  const [invoiceDetailsOpen, setInvoiceDetailsOpen] = useState(false);
  const [loadingInv, setLoadingInv] = useState(false);
  const [invQ, setInvQ] = useState("");
  const [invSummary, setInvSummary] = useState<InvoiceSummaryDTO | null>(null);
  const pendingInvoiceScrollRestoreRef = useRef<number | null>(null);
  const [openInvoiceMenu, setOpenInvoiceMenu] = useState<InvoiceMenuTarget | null>(null);
  const invoiceMenuRef = useRef<HTMLDivElement | null>(null);
  const invoiceMenuFocusLastRef = useRef(false);
  const activeInvoiceMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [invoiceMenuPosition, setInvoiceMenuPosition] = useState<InvoiceMenuPosition | null>(null);
  const [invoiceEmailDraft, setInvoiceEmailDraft] = useState<InvoiceEmailPreviewResult | null>(
    null
  );
  const [invoiceEmailInvoiceID, setInvoiceEmailInvoiceID] = useState<number | null>(null);
  const [invoiceEmailSending, setInvoiceEmailSending] = useState(false);

  // Payment modal state
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  const [paymentSaving, setPaymentSaving] = useState(false);
  const paymentSubmissionRef = useRef(newPaymentSubmission());
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(calendarDate());
  const [paymentReference, setPaymentReference] = useState<{ label: string; remaining: number }>();
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "bank">("cash");
  const [paymentNote, setPaymentNote] = useState("");
  const [paymentStudentId, setPaymentStudentId] = useState<number>(0);
  const [paymentStudentName, setPaymentStudentName] = useState("");
  const [paymentInvoiceId, setPaymentInvoiceId] = useState<number | undefined>(undefined);
  const [returnToDebtDetailsAfterPayment, setReturnToDebtDetailsAfterPayment] = useState(false);
  const [ensureAllPDFsResult, setEnsureAllPDFsResult] = useState<EnsureAllPDFsResult | null>(null);

  const syncDraftInvoices = useCallback(
    async (showFeedback = true) => {
      const beforeDrafts = await listInvoices(year, month, "draft");
      const res = await genDrafts(year, month);
      const afterDrafts = await listInvoices(year, month, "draft");

      const afterIds = new Set(afterDrafts.map((item) => item.id));
      const removed = beforeDrafts.filter((item) => !afterIds.has(item.id)).length;

      if (showFeedback && (res.created > 0 || res.updated > 0 || removed > 0)) {
        const parts = [];
        if (res.created > 0) parts.push(t("msg.createdCount", { count: res.created }));
        if (res.updated > 0) parts.push(t("msg.updatedCount", { count: res.updated }));
        if (removed > 0) parts.push(t("msg.deletedCount", { count: removed }));
        showMessage(t("msg.invoiceSyncSummary", { parts: parts.join(", ") }));
      }
    },
    [year, month, showMessage, t]
  );

  const invoiceListRequest = useRef(0);
  const loadInvoices = useCallback(
    async (options?: {
      syncDrafts?: boolean;
      showSyncFeedback?: boolean;
      reportFailure?: boolean;
    }) => {
      const request = ++invoiceListRequest.current;
      setLoadingInv(true);
      try {
        await ensureStudentsLoaded();
        if (options?.syncDrafts !== false) {
          await syncDraftInvoices(options?.showSyncFeedback ?? true);
        }
        const li = await listInvoices(year, month, invStatus);
        if (request === invoiceListRequest.current) setInvItems(li);
      } catch (e: any) {
        if (request !== invoiceListRequest.current) return;
        setInvItems([]);
        if (options?.reportFailure) throw e;
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      } finally {
        if (request === invoiceListRequest.current) setLoadingInv(false);
      }
    },
    [year, month, invStatus, ensureStudentsLoaded, showMessage, syncDraftInvoices, t]
  );

  useEffect(() => {
    if (tab === "invoice") {
      void loadInvoices({ syncDrafts: false });
    }
  }, [tab, loadInvoices]);

  useLayoutEffect(() => {
    const scrollY = pendingInvoiceScrollRestoreRef.current;
    if (scrollY === null) return;

    pendingInvoiceScrollRestoreRef.current = null;
    requestAnimationFrame(() => {
      window.scrollTo({ top: scrollY, behavior: "auto" });
    });
  }, [invItems]);

  // ---------------- Debtors ----------------
  const [debtors, setDebtors] = useState<DebtorDTO[]>([]);
  const [debtorsLoading, setDebtorsLoading] = useState(false);
  const [debtorActivityFilter, setDebtorActivityFilter] = useState<DebtorActivityFilter>("all");
  const [debtDetailsOpen, setDebtDetailsOpen] = useState(false);
  const [selectedDebtor, setSelectedDebtor] = useState<DebtorDTO | null>(null);
  const [debtDetails, setDebtDetails] = useState<DebtInvoiceDTO[]>([]);
  const [debtDetailsLoading, setDebtDetailsLoading] = useState(false);

  const loadDebtors = useCallback(
    async (reportFailure = false) => {
      setDebtorsLoading(true);
      try {
        const data = await listDebtors();
        setDebtors(data);
        return data;
      } catch (e: any) {
        if (reportFailure) throw e;
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
        return [];
      } finally {
        setDebtorsLoading(false);
      }
    },
    [showMessage, t]
  );

  useEffect(() => {
    if (!appReady) return;
    if (tab === "debtors") loadDebtors();
  }, [appReady, tab, loadDebtors]);

  async function openDebtDetails(debtor: DebtorDTO) {
    setSelectedDebtor(debtor);
    setDebtDetailsOpen(true);
    setDebtDetails([]);
    setDebtDetailsLoading(true);

    try {
      const details = await studentDebtDetails(debtor.studentId);
      setDebtDetails(details);
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    } finally {
      setDebtDetailsLoading(false);
    }
  }

  async function copyDebtMessage(locale: "ru" | "lv") {
    if (!selectedDebtor || debtDetailsLoading || debtDetails.length === 0) return;

    try {
      const recipientName = await resolveDebtReminderRecipient(
        selectedDebtor.studentId,
        selectedDebtor.studentName
      );
      const text = buildDebtReminderMessage(locale, selectedDebtor, debtDetails, recipientName);
      await copyTextToClipboard(text);
      showMessage(locale === "ru" ? t("msg.debtReminderRuCopied") : t("msg.debtReminderLvCopied"));
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  async function copyDebtMessageForDebtor(debtor: DebtorDTO, locale: "ru" | "lv") {
    try {
      const [details, recipientName] = await Promise.all([
        studentDebtDetails(debtor.studentId),
        resolveDebtReminderRecipient(debtor.studentId, debtor.studentName),
      ]);
      if (details.length === 0) {
        showMessage(t("msg.noOpenDebtsStudent"), "error");
        return;
      }
      const text = buildDebtReminderMessage(locale, debtor, details, recipientName);
      await copyTextToClipboard(text);
      showMessage(locale === "ru" ? t("msg.copyRu") : t("msg.copyLv"));
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }

  const filteredInvItems = useMemo(() => {
    const q = invQ.trim().toLowerCase();
    if (!q) return invItems;

    return invItems.filter((it) => {
      const s = studentIndex.get(it.studentId);
      const name = (it.studentName ?? "").toLowerCase();
      const number = (it.number ?? "").toLowerCase();
      const email = (s?.email ?? "").toLowerCase();
      const phone = (s?.phone ?? "").toLowerCase();
      return name.includes(q) || number.includes(q) || email.includes(q) || phone.includes(q);
    });
  }, [invItems, invQ, studentIndex]);

  const loadInvoiceDetails = useCallback(async (id: number) => {
    const iv = await getInvoice(id);
    setSelectedInv(iv);
    if (iv.status !== "draft") {
      const summary = await invoiceSummary(id);
      setInvSummary(summary);
      return { invoice: iv, summary };
    } else {
      setInvSummary(null);
      return { invoice: iv, summary: null };
    }
  }, []);

  const onOpenInvoice = async (id: number) => {
    try {
      setOpenInvoiceMenu(null);
      await loadInvoiceDetails(id);
      setInvoiceDetailsOpen(true);
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  };

  const closeInvoiceMenu = useCallback((restoreFocus = true) => {
    if (restoreFocus) activeInvoiceMenuTriggerRef.current?.focus({ preventScroll: true });
    activeInvoiceMenuTriggerRef.current = null;
    setOpenInvoiceMenu(null);
    setInvoiceMenuPosition(null);
  }, []);

  const openPaymentModal = (inv?: InvoiceDTO, summary?: InvoiceSummaryDTO | null) => {
    if (paymentSubmissionRef.current.pending) return;
    const currentInv = inv ?? selectedInv;
    const currentSummary = summary !== undefined ? summary : invSummary;
    if (
      !currentInv ||
      !currentSummary ||
      currentSummary.invoiceId !== currentInv.id ||
      !canPayInvoice(currentInv.status, currentSummary.remaining) ||
      !canPayInvoice(currentSummary.status, currentSummary.remaining)
    ) {
      return;
    }
    paymentSubmissionRef.current = newPaymentSubmission();
    setReturnToDebtDetailsAfterPayment(false);
    const remaining = currentSummary.remaining;
    setPaymentStudentId(currentInv.studentId);
    setPaymentStudentName(currentInv.studentName);
    setPaymentReference({ label: currentInv.number || "#" + currentInv.id, remaining });
    setPaymentInvoiceId(currentInv.id);
    setPaymentAmount(remaining.toFixed(2));
    setPaymentError("");
    setPaymentDate(calendarDate());
    setPaymentMethod("cash");
    setPaymentNote("");
    setPaymentModalOpen(true);
  };

  const openPaymentModalForInvoice = async (id: number, cardStudentId?: number) => {
    const request = cardStudentId === undefined ? null : Symbol();
    if (request) {
      if (studentInvoicePaymentRequest.current) return;
      studentInvoicePaymentRequest.current = request;
      setOpeningStudentInvoicePayment(true);
    }
    const stillOnSelectedPeriod = () =>
      !request ||
      (studentInvoicePaymentRequest.current === request && openedStudentId.current === cardStudentId);

    try {
      const [invoice, summary] = await Promise.all([getInvoice(id), invoiceSummary(id)]);
      if (!stillOnSelectedPeriod()) return;
      if (
        !canPayInvoice(invoice.status, summary.remaining) ||
        !canPayInvoice(summary.status, summary.remaining)
      ) {
        const paid = summary.status === "paid" || summary.status === "paid_pending_pdf";
        showMessage(
          t(paid ? "studentFinance.invoiceAlreadyPaid" : "studentFinance.invoiceUnavailable"),
          "error"
        );
        await refreshStudentCardData(invoice.studentId);
        if (!request) await loadInvoices({ syncDrafts: false });
        return;
      }
      openPaymentModal(invoice, summary);
    } catch (error) {
      if (!stillOnSelectedPeriod()) return;
      showMessage(t("msg.errorGeneric", { message: String(error) }), "error");
      if (cardStudentId !== undefined) await refreshStudentCardData(cardStudentId);
    } finally {
      if (request && studentInvoicePaymentRequest.current === request) {
        cancelStudentInvoicePaymentOpening();
      }
    }
  };

  function openStudentPayment(id: number, name: string, debt: number, returnToDebtDetails = false) {
    if (paymentSubmissionRef.current.pending) return;
    paymentSubmissionRef.current = newPaymentSubmission();
    setPaymentError("");
    setPaymentDate(calendarDate());
    setPaymentReference(undefined);
    setPaymentStudentId(id);
    setPaymentStudentName(name);
    setPaymentInvoiceId(undefined);
    setPaymentAmount(debt > 0 ? debt.toFixed(2) : "");
    setPaymentMethod("cash");
    setPaymentNote("");
    setReturnToDebtDetailsAfterPayment(returnToDebtDetails);
    setPaymentModalOpen(true);
  }
  const openDebtorPaymentModal = (d: DebtorDTO, back = false) =>
    openStudentPayment(d.studentId, d.studentName, d.debt, back);
  function closePaymentModal() {
    if (paymentSubmissionRef.current.pending) return;
    setPaymentModalOpen(false);
    if (returnToDebtDetailsAfterPayment) setDebtDetailsOpen(true);
    setReturnToDebtDetailsAfterPayment(false);
  }

  const openPaymentFromDebtDetails = () => {
    if (!selectedDebtor) return;
    setDebtDetailsOpen(false);
    openDebtorPaymentModal(selectedDebtor, true);
  };

  const [pendingPaymentRefresh, setPendingPaymentRefresh] = useState<number | null>(null);
  const refreshFinance = useCallback(
    async (studentId: number) => {
      setFinanceRevision((revision) => revision + 1);
      const [updatedDebtors] = await Promise.all([
        loadDebtors(true),
        loadAllStudents(),
        refreshStudentCardData(studentId, true),
        tab === "dashboard" ? loadDashboard(true) : undefined,
        tab === "invoice" ? loadInvoices({ syncDrafts: false, reportFailure: true }) : undefined,
        invoiceDetailsOpen && selectedInv?.studentId === studentId
          ? loadInvoiceDetails(selectedInv.id)
          : undefined,
      ]);
      return updatedDebtors;
    },
    [
      loadDebtors,
      loadAllStudents,
      refreshStudentCardData,
      tab,
      loadDashboard,
      loadInvoices,
      invoiceDetailsOpen,
      selectedInv,
      loadInvoiceDetails,
    ]
  );

  async function refreshAfterPayment(studentId: number) {
    const updatedDebtors = await refreshFinance(studentId);
    if (returnToDebtDetailsAfterPayment && selectedDebtor?.studentId === studentId) {
      const [details, balance] = await Promise.all([
        studentDebtDetails(studentId),
        studentBalance(studentId),
      ]);
      setSelectedDebtor(
        updatedDebtors.find((d) => d.studentId === studentId) ?? { ...selectedDebtor, ...balance }
      );
      setDebtDetails(details);
      setDebtDetailsLoading(false);
      setDebtDetailsOpen(true);
    }
    setReturnToDebtDetailsAfterPayment(false);
    setPendingPaymentRefresh(null);
  }

  const handleCreatePayment = async () => {
    if (paymentSubmissionRef.current.pending) return;
    const amount = parseFloat(paymentAmount);
    if (paymentStudentId <= 0) {
      showMessage(t("msg.paymentStudentMissing"), "error");
      return;
    }
    if (isNaN(amount) || amount <= 0) {
      showMessage(t("msg.paymentAmountInvalid"), "error");
      return;
    }

    setPaymentError("");
    setPaymentSaving(true);
    try {
      const outcome = await submitPayment(
        paymentSubmissionRef.current,
        {
          studentId: paymentStudentId,
          invoiceId: paymentInvoiceId,
          amount,
          method: paymentMethod,
          note: paymentNote,
          paidAt: paymentDate,
        },
        (request) =>
          createPayment(
            request.studentId,
            request.invoiceId,
            request.amount,
            request.method,
            request.paidAt,
            request.note,
            request.operationId
          ),
        {
          afterSaved: async () => {
            setPaymentModalOpen(false);
            showMessage(t("msg.paymentRecorded"));
            try {
              await refreshAfterPayment(paymentStudentId);
            } catch {
              // Retry only the reads. The server already recorded the payment.
              try {
                await refreshAfterPayment(paymentStudentId);
              } catch (error) {
                setPendingPaymentRefresh(paymentStudentId);
                throw error;
              }
            }
          },
        }
      );
      if (outcome?.refreshFailed) showMessage(t("msg.paymentSavedRefreshFailed"), "error");
    } catch (e: any) {
      setPaymentError(t("msg.errorGeneric", { message: String(e?.message ?? e) }));
    } finally {
      setPaymentSaving(false);
    }
  };

  const onIssueOne = async (id: number) => {
    try {
      closeInvoiceMenu();
      const scrollY = window.scrollY;
      const currentInvoice =
        (selectedInv?.id === id && invoiceDetailsOpen ? selectedInv : undefined) ??
        invItems.find((item) => item.id === id);
      if (!currentInvoice) {
        throw new Error(t("msg.invoiceNotFound"));
      }
      const res = await issueOne(id, currentInvoice.version);
      pendingInvoiceScrollRestoreRef.current = scrollY;
      await refreshFinance(currentInvoice.studentId);
      const feedback = buildIssueFeedback(res, t);
      showMessage(feedback.text, feedback.type);
    } catch (e: any) {
      if (isStaleRevisionError(e)) {
        showMessage(t("msg.recordConflict"), "error");
        return;
      }
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  };

  const onReopenToDraft = useCallback(
    async (id: number) => {
      closeInvoiceMenu();
      const currentInvoice =
        (selectedInv?.id === id && invoiceDetailsOpen ? selectedInv : undefined) ??
        invItems.find((item) => item.id === id);
      if (!currentInvoice) {
        showMessage(t("msg.invoiceNotFound"), "error");
        return;
      }
      const creditAmount = currentInvoice.reopenCreditAmount ?? 0;
      showConfirm(
        creditAmount > 0
          ? t("msg.invoiceReopenCreditConfirm", { amount: formatEUR(creditAmount) })
          : t("msg.invoiceReopenConfirm"),
        async () => {
          try {
            const result = await reopenToDraft(id, currentInvoice.version);
            await refreshFinance(currentInvoice.studentId);
            showMessage(
              result.restoredCredit > 0
                ? t("msg.invoiceReopenedCredit", { amount: formatEUR(result.restoredCredit) })
                : t("msg.invoiceReopened")
            );
          } catch (e: any) {
            if (isStaleRevisionError(e)) {
              showMessage(t("msg.recordConflict"), "error");
              return;
            }
            showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
          }
        },
        t("button.reopenDraft"),
        "primary"
      );
    },
    [
      closeInvoiceMenu,
      formatEUR,
      invItems,
      invoiceDetailsOpen,
      refreshFinance,
      selectedInv,
      showConfirm,
      showMessage,
      t,
    ]
  );

  const onGeneratePdf = useCallback(
    async (id: number) => {
      try {
        closeInvoiceMenu();
        const pdf = await ensurePdf(id);
        await loadInvoices({ syncDrafts: false });
        if (invoiceDetailsOpen && selectedInv?.id === id) {
          await loadInvoiceDetails(id);
        }
        showMessage(t("msg.pdfReady", { path: pdf.localPath ?? pdf.filename }));
      } catch (e: any) {
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      }
    },
    [
      closeInvoiceMenu,
      invoiceDetailsOpen,
      loadInvoiceDetails,
      loadInvoices,
      selectedInv,
      showMessage,
      t,
    ]
  );

  const onEnsureAllPDFs = useCallback(async () => {
    try {
      const result = await ensureAllPdfs(year, month);
      await loadInvoices({ syncDrafts: false });
      if (invoiceDetailsOpen && selectedInv) {
        await loadInvoiceDetails(selectedInv.id);
      }
      setEnsureAllPDFsResult(result);
    } catch (e: any) {
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }, [
    invoiceDetailsOpen,
    loadInvoiceDetails,
    loadInvoices,
    month,
    selectedInv,
    showMessage,
    t,
    year,
  ]);

  const onDownloadPdf = useCallback(
    async (id: number) => {
      try {
        closeInvoiceMenu();
        const pdf = await ensurePdf(id);
        await loadInvoices({ syncDrafts: false });
        if (invoiceDetailsOpen && selectedInv?.id === id) {
          await loadInvoiceDetails(id);
        }

        if (!pdf.downloadUrl) {
          showMessage(t("msg.errorGeneric", { message: t("msg.pdfDownloadUnavailable") }), "error");
          return;
        }

        const link = document.createElement("a");
        link.href = pdf.downloadUrl;
        link.download = pdf.filename;
        link.rel = "noopener";
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        showMessage(t("msg.pdfDownloaded", { filename: pdf.filename }));
      } catch (e: any) {
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      }
    },
    [
      closeInvoiceMenu,
      invoiceDetailsOpen,
      loadInvoiceDetails,
      loadInvoices,
      selectedInv,
      showMessage,
      t,
    ]
  );

  const closeInvoiceEmailModal = useCallback(() => {
    setInvoiceEmailDraft(null);
    setInvoiceEmailInvoiceID(null);
    setInvoiceEmailSending(false);
  }, []);

  const onPreviewInvoiceEmail = useCallback(
    async (id: number) => {
      try {
        closeInvoiceMenu();
        const preview = await previewInvoiceEmail(id);
        setInvoiceEmailDraft(preview);
        setInvoiceEmailInvoiceID(id);
      } catch (e: any) {
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      }
    },
    [closeInvoiceMenu, showMessage, t]
  );

  const onSendInvoiceEmail = useCallback(async () => {
    if (!invoiceEmailDraft || invoiceEmailInvoiceID == null) return;
    if (invoiceEmailDraft.to.trim() === "") {
      showMessage(t("msg.invoiceEmailRecipientRequired"), "error");
      return;
    }
    try {
      setInvoiceEmailSending(true);
      const result = await sendInvoiceEmail(invoiceEmailInvoiceID, {
        to: invoiceEmailDraft.to,
        subject: invoiceEmailDraft.subject,
        body: invoiceEmailDraft.body,
      });
      await loadInvoices({ syncDrafts: false });
      if (invoiceDetailsOpen && selectedInv?.id === invoiceEmailInvoiceID) {
        await loadInvoiceDetails(invoiceEmailInvoiceID);
      }
      closeInvoiceEmailModal();
      showMessage(t("msg.invoiceEmailSent", { email: result.to }));
    } catch (e: any) {
      setInvoiceEmailSending(false);
      showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
    }
  }, [
    closeInvoiceEmailModal,
    invoiceDetailsOpen,
    invoiceEmailDraft,
    invoiceEmailInvoiceID,
    loadInvoiceDetails,
    loadInvoices,
    selectedInv,
    showMessage,
    t,
  ]);

  const buildInvoiceMenuItems = (
    invoice: Pick<InvoiceDTO, "id" | "status" | "canReopenDraft"> & { pdfReady?: boolean },
    kind: InvoiceMenuTarget["kind"] = "modal"
  ) => {
    const actions = kind === "row" ? getInvoiceRowActions(invoice).menu : getInvoiceMenuActions(invoice);
    return actions.map((action) => ({
      icon: invoiceMenuIcons[action],
      label: t(action === "recordPayment" ? "button.recordPayment" : `button.${action}`),
      onClick: () => {
        if (action === "open") void onOpenInvoice(invoice.id);
        if (action === "downloadPdf") void onDownloadPdf(invoice.id);
        if (action === "recordPayment") void openPaymentModalForInvoice(invoice.id);
        if (action === "reopenDraft") void onReopenToDraft(invoice.id);
      },
    }));
  };

  const openInvoiceMenuAtTrigger = (
    kind: InvoiceMenuTarget["kind"],
    invoice: Pick<InvoiceDTO, "id" | "status" | "canReopenDraft"> & { pdfReady?: boolean },
    trigger: HTMLButtonElement,
    focusLast = false
  ) => {
    const menuItems = buildInvoiceMenuItems(invoice, kind);
    if (menuItems.length === 0) {
      closeInvoiceMenu();
      return;
    }
    const triggerRect = trigger.getBoundingClientRect();
    const edge = 12;
    const width = Math.min(208, window.innerWidth - edge * 2);
    const gap = 6;
    const itemHeight = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--control-compact-height")
    );
    const menuHeight = menuItems.length * (itemHeight + 2) + 12;
    const above = triggerRect.top - gap - edge;
    const below = window.innerHeight - triggerRect.bottom - gap - edge;
    const openUpward = below < menuHeight && above > below;
    const maxHeight = Math.max(1, openUpward ? above : below);
    const top = openUpward ? triggerRect.top - gap : triggerRect.bottom + gap;
    const left = Math.min(window.innerWidth - width - edge, Math.max(edge, triggerRect.right - width));
    activeInvoiceMenuTriggerRef.current = trigger;
    invoiceMenuFocusLastRef.current = focusLast;
    setInvoiceMenuPosition({ top, left, width, maxHeight, openUpward });
    setOpenInvoiceMenu({ kind, invoiceId: invoice.id });
  };

  const toggleInvoiceMenu = (
    kind: InvoiceMenuTarget["kind"],
    invoice: Pick<InvoiceDTO, "id" | "status"> & { pdfReady?: boolean },
    trigger: HTMLButtonElement
  ) => {
    if (openInvoiceMenu?.kind === kind && openInvoiceMenu.invoiceId === invoice.id) {
      closeInvoiceMenu();
      return;
    }
    openInvoiceMenuAtTrigger(kind, invoice, trigger);
  };

  useLayoutEffect(() => {
    if (!openInvoiceMenu) return;
    const items = invoiceMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    const item = invoiceMenuFocusLastRef.current ? items?.[items.length - 1] : items?.[0];
    item?.focus();
  }, [openInvoiceMenu]);

  useEffect(() => {
    if (!openInvoiceMenu) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (invoiceMenuRef.current?.contains(target)) return;
      if (activeInvoiceMenuTriggerRef.current?.contains(target)) return;
      closeInvoiceMenu(false);
    };

    const handleViewportChange = (event: Event) => {
      if (event.target instanceof Node && invoiceMenuRef.current?.contains(event.target)) return;
      closeInvoiceMenu(false);
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [closeInvoiceMenu, openInvoiceMenu]);

  const previousInvoiceDetailsOpenRef = useRef(invoiceDetailsOpen);
  const previousTabRef = useRef(tab);

  useEffect(() => {
    const invoiceDetailsChanged = previousInvoiceDetailsOpenRef.current !== invoiceDetailsOpen;
    const tabChanged = previousTabRef.current !== tab;

    previousInvoiceDetailsOpenRef.current = invoiceDetailsOpen;
    previousTabRef.current = tab;

    if ((invoiceDetailsChanged || tabChanged) && openInvoiceMenu) {
      closeInvoiceMenu();
    }
  }, [closeInvoiceMenu, invoiceDetailsOpen, openInvoiceMenu, tab]);

  const renderInvoiceActionsMenu = (
    invoice: Pick<InvoiceDTO, "id" | "status"> & { pdfReady?: boolean },
    options?: { kind?: InvoiceMenuTarget["kind"] }
  ) => {
    const kind = options?.kind ?? "row";
    const isOpen = openInvoiceMenu?.kind === kind && openInvoiceMenu.invoiceId === invoice.id;
    const menuItems = buildInvoiceMenuItems(invoice, kind);

    if (menuItems.length === 0) return null;

    return (
      <div className="invoiceActionsMenu">
        <button
          type="button"
          className={
            kind === "row"
              ? "invoiceActionsMenuTrigger controlIconButton controlCompact"
              : "invoiceActionsMenuTrigger"
          }
          id={`invoice-menu-trigger-${kind}-${invoice.id}`}
          aria-label={kind === "row" ? t("button.invoiceActions", { invoice: invoice.id }) : t("msg.more")}
          aria-controls={isOpen ? "invoice-actions-menu" : undefined}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              openInvoiceMenuAtTrigger(kind, invoice, event.currentTarget, event.key === "ArrowUp");
            }
          }}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onMouseDown={(event) => {
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            toggleInvoiceMenu(kind, invoice, event.currentTarget);
          }}
        >
          {kind === "row" ? <ControlIcon name="more" /> : t("msg.more")}
        </button>
      </div>
    );
  };

  const onGenerateArchivePdf = useCallback(
    async (id: number) => {
      try {
        const pdf = await ensurePdf(id);
        await loadInvoiceArchive();
        showMessage(t("msg.pdfReady", { path: pdf.localPath ?? pdf.filename }));
      } catch (e: any) {
        showMessage(t("msg.errorGeneric", { message: String(e?.message ?? e) }), "error");
      }
    },
    [loadInvoiceArchive, showMessage, t]
  );

  // ---------------- Render ----------------

  const selectedInvPdfReady = selectedInv?.pdfReady ?? false;
  const openInvoiceMenuInvoice = openInvoiceMenu?.kind === "modal"
    ? selectedInv && { ...selectedInv, pdfReady: selectedInvPdfReady }
    : invItems.find((item) => item.id === openInvoiceMenu?.invoiceId);
  const openInvoiceMenuItems = openInvoiceMenu && openInvoiceMenuInvoice
    ? buildInvoiceMenuItems(openInvoiceMenuInvoice, openInvoiceMenu.kind)
    : [];

  const financeTab = tab === "invoice" || tab === "payments" || tab === "debtors" || tab === "teacherHours";
  const activeNav = financeTab
    ? "invoice"
    : tab === "enrollments"
      ? "courses"
      : tab === "audit"
        ? "settings"
        : tab;
  const tabs: AppTab[] = ["dashboard", "students", "courses", "attendance", "invoice"].map(
    (id) => ({ id, label: t(id === "invoice" ? "work.finance" : "tabs." + id) })
  );
  const title =
    tab === "enrollments"
      ? allCourses.find((c) => c.id === enrCourseFilter)?.name || t("tabs.enrollments")
      : tabs.find((item) => item.id === activeNav)?.label || t("tabs.settings");
  const [financeRevision, setFinanceRevision] = useState(0);
  const [periodPayments, setPeriodPayments] = useState<PaymentReceiptDTO[] | null>(null);
  const [periodInvoices, setPeriodInvoices] = useState<InvoiceListItemView[] | null>(null);
  const [periodError, setPeriodError] = useState(false);
  useEffect(() => {
    if (!appReady || (tab !== "payments" && tab !== "debtors")) return;
    let current = true;
    setPeriodError(false);
    setPeriodInvoices(null);
    setPeriodPayments(null);
    async function load() {
      const api = await getTransport();
      if (tab === "payments") {
        const rows = await api.monthPayments(year, month);
        if (current) setPeriodPayments(rows);
      } else {
        const rows = await api.listInvoices(year, month, "all");
        if (current) setPeriodInvoices(rows);
      }
    }
    void load().catch((error) => {
      if (current) {
        setPeriodError(true);
        showMessage(t("msg.errorGeneric", { message: String(error) }), "error");
      }
    });
    return () => {
      current = false;
    };
  }, [appReady, tab, year, month, financeRevision, t, showMessage]);
  const [coursesByStudent, setCoursesByStudent] = useState(new Map<number, string[]>());
  useEffect(() => {
    if (!appReady || tab !== "students" || studentCardOpen) return;
    let current = true;
    void listEnrollments()
      .then((rows) => {
        const map = new Map<number, string[]>();
        for (const row of rows) {
          const names = map.get(row.studentId) ?? [];
          names.push(row.courseName);
          map.set(row.studentId, names);
        }
        if (current) setCoursesByStudent(map);
      })
      .catch((error) => {
        if (current) showMessage(t("msg.errorGeneric", { message: String(error) }), "error");
      });
    return () => {
      current = false;
    };
  }, [appReady, tab, studentCardOpen, t, showMessage]);

  return (
    <div className="container">
      {message && <NotificationToast message={message} onDismiss={clearMessage} t={t} />}
      {confirmDialog?.isOpen && (
        <ConfirmDialog
          dialog={confirmDialog}
          onConfirm={handleConfirmYes}
          onCancel={handleConfirmNo}
          t={t}
        />
      )}

      {authLoading ? (
        <div className="authShell">
          <section className="authCard">
            <div className="workspaceEyebrow">{t("auth.eyebrow")}</div>
            <h1>{t("label.loading")}</h1>
          </section>
        </div>
      ) : authRequired && !isAuthenticated ? (
        <LoginScreen
          username={loginUsername}
          password={loginPassword}
          rememberMe={loginRememberMe}
          pending={loginPending}
          error={loginError}
          sessionExpired={sessionExpired}
          onUsernameChange={setLoginUsername}
          onPasswordChange={setLoginPassword}
          onRememberMeChange={setLoginRememberMe}
          onSubmit={handleLogin}
          t={t}
        />
      ) : (
        <TableSortProvider
          key={currentSessionUser?.id ?? "anonymous"}
          accountId={currentSessionUser?.id}
          locale={uiLocale}
        >
          <AppShell
            tabs={tabs}
            activeTab={studentCardOpen ? "students" : activeNav}
            title={title}
            t={t}
            hideTitle={studentCardOpen}
            students={allStudents}
            onOpenStudent={(st) => navigateFromAttendance(() => openStudentCard(st))}
            onPay={(st) =>
              navigateFromAttendance(() => openStudentPayment(st.id, st.fullName, st.debt))
            }
            onTabChange={(next) => navigateFromAttendance(() => navigateTab(next as Tab))}
            onSettings={() => navigateFromAttendance(() => navigateTab("settings"))}
            onLogout={
              authRequired
                ? () =>
                    navigateFromAttendance(async () => {
                      await handleLogout();
                      navigateTab("dashboard");
                      setInvoiceDetailsOpen(false);
                      setDebtDetailsOpen(false);
                      setPendingPaymentRefresh(null);
                    })
                : undefined
            }
            account={currentSessionUser?.username}
            onRelease={
              releaseNotice.snapshot.available ? () => releaseNotice.controller?.open() : undefined
            }
            year={year}
            month={month}
            months={uiMonths}
            showPeriod={financeTab || tab === "dashboard" || tab === "attendance"}
            onPeriod={(y, m) =>
              navigateFromAttendance(() => {
                setYear(y);
                setMonth(m);
              })
            }
          >
            {pendingPaymentRefresh !== null && (
              <p role="status">
                {t("msg.paymentSavedRefreshFailed")}{" "}
                <button
                  onClick={() =>
                    void refreshAfterPayment(pendingPaymentRefresh).catch(() =>
                      showMessage(t("msg.paymentSavedRefreshFailed"), "error")
                    )
                  }
                >
                  {t("work.retry")}
                </button>
              </p>
            )}
            <div className="originScreen" hidden={studentCardOpen}>
              {financeTab && (
                <nav className="sectionTabs" aria-label={t("work.finance")}>
                  {(["invoice", "debtors", "payments"] as const).map((key) => (
                    <button
                      key={key}
                      aria-current={tab === key ? "page" : undefined}
                      onClick={() => navigateTab(key)}
                    >
                      {t(
                        key === "invoice"
                          ? "tabs.invoice"
                          : key === "debtors"
                            ? "work.debts"
                            : "work.payments"
                      )}
                    </button>
                  ))}
                  {sessionCapabilities.manageTeacherHours && (
                    <button aria-current={tab === "teacherHours" ? "page" : undefined} onClick={() => navigateTab("teacherHours")}>
                      {t("teacherHours.title")}
                    </button>
                  )}
                </nav>
              )}
              {tab === "teacherHours" && sessionCapabilities.manageTeacherHours && (
                <Suspense fallback={<p role="status">{t("label.loading")}</p>}>
                  <TeacherHoursScreen key={`${year}-${month}`} year={year} month={month} t={t} locale={uiLocale} formatEUR={formatEUR} />
                </Suspense>
              )}
              {(tab === "payments" || tab === "debtors") && periodError && (
                <button onClick={() => setFinanceRevision((n) => n + 1)}>{t("work.retry")}</button>
              )}
              {tab === "payments" && !periodError && (
                <PaymentsScreen
                  rows={periodPayments}
                  t={t}
                  formatEUR={formatEUR}
                  onStudent={openStudentCardById}
                  onInvoice={onOpenInvoice}
                />
              )}
              {(tab === "settings" || tab === "audit") && canViewAuditLog && (
                <nav className="sectionTabs" aria-label={t("tabs.settings")}>
                  {(["settings", "audit"] as const).map((key) => (
                    <button
                      key={key}
                      aria-current={tab === key ? "page" : undefined}
                      onClick={() => navigateTab(key)}
                    >
                      {t("tabs." + key)}
                    </button>
                  ))}
                </nav>
              )}
              {tab === "dashboard" && (
                <DashboardScreen
                  overview={overview}
                  loading={overviewLoading}
                  debtors={debtors}
                  t={t}
                  formatEUR={formatEUR}
                  paymentMethodLabel={localizedPaymentMethodLabel}
                  onOpenStudents={() => {
                    setStudentStatusFilter("active");
                    setStudentDebtFilter("all");
                    navigateTab("students");
                  }}
                  onOpenPayments={() => navigateTab("payments")}
                  onOpenInvoices={() => setTab("invoice")}
                  onOpenDebtors={() => setTab("debtors")}
                  onOpenStudent={(studentId) => void openStudentCardById(studentId)}
                  locale={uiLocale}
                  recentPayments={recentPayments}
                />
              )}

              {tab === "courses" && (
                <CoursesScreen
                  rosterVisible={!studentCardOpen}
                  rosterRevision={courseRosterRevision}
                  billingModeLabel={localizedBillingModeLabel}
                  onOpenRosterStudent={openStudentCardById}
                  onAddEnrollment={openAddEnrollment}
                  onEditEnrollment={openEditEnrollment}
                  loading={courseLoading}
                  courses={courseList}
                  savedCourse={savedCourse}
                  query={courseQ}
                  typeFilter={courseTypeFilter}
                  teacherFilter={courseTeacherFilter}
                  pricingFilter={coursePricingFilter}
                  teacherOptions={courseTeacherOptions}
                  hasActiveFilters={courseFiltersActive}
                  canDeleteCourses={canDeleteCourses}
                  courseTypeLabel={localizedCourseTypeLabel}
                  formatEUR={formatEUR}
                  onQueryChange={setCourseQ}
                  onTypeFilterChange={setCourseTypeFilter}
                  onTeacherFilterChange={setCourseTeacherFilter}
                  onPricingFilterChange={setCoursePricingFilter}
                  onClearFilters={clearCourseFilters}
                  onAddCourse={openAddCourse}
                  onEditCourse={openEditCourse}
                  onDeleteCourse={(courseId) => void removeCourse(courseId)}
                  courseModalOpen={courseModalOpen}
                  editingCourse={Boolean(editingCourse)}
                  cfName={cfName}
                  cfTeacherSearch={cfTeacherSearch}
                  cfTeacherId={cfTeacherId}
                  cfTeacherPickerOpen={cfTeacherPickerOpen}
                  selectedCourseTeacher={selectedCourseTeacher}
                  filteredTeachers={filteredTeachers}
                  exactTeacherMatch={exactTeacherMatch}
                  cfTeacherCreating={cfTeacherCreating}
                  cfType={cfType}
                  cfLessonPrice={cfLessonPrice}
                  cfSubscriptionPrice={cfSubscriptionPrice}
                  cfTeacherComboRef={cfTeacherComboRef}
                  onCfNameChange={setCfName}
                  onCfTeacherSearchChange={setCfTeacherSearch}
                  onCfTeacherIdChange={setCfTeacherId}
                  onCfTeacherPickerOpenChange={setCfTeacherPickerOpen}
                  onAddTeacherFromCourseForm={addTeacherFromCourseForm}
                  onCfTypeChange={handleCourseTypeChange}
                  onCfLessonPriceChange={(value) =>
                    handleCoursePriceChange(value, setCfLessonPrice)
                  }
                  onCfSubscriptionPriceChange={(value) =>
                    handleCoursePriceChange(value, setCfSubscriptionPrice)
                  }
                  onSaveCourse={() => void saveCourse()}
                  onCloseCourseModal={() => setCourseModalOpen(false)}
                  t={t}
                />
              )}

              {tab === "attendance" && (
                <AttendanceScreen
                  key={`${year}-${month}`}
                  editor={attendance.editor}
                  snapshot={attendance.snapshot}
                  canPreviewJournalImport={Boolean(sessionCapabilities.previewJournalImport)}
                  canPhotoImport={Boolean(sessionCapabilities.journalPhotoImport)}
                  locale={uiLocale}
                  phones={attendancePhones}
                  courseTypeLabel={localizedCourseTypeLabel}
                  formatEUR={formatEUR}
                  onRefresh={() => void loadAttendance()}
                  onJournalAttendance={(result) => {
                    setYear(result.year);
                    setMonth(result.month);
                  }}
                  onJournalApplied={() => {
                    setFinanceRevision((revision) => revision + 1);
                    void loadInvoices({ syncDrafts: false });
                  }}
                  onJournalInvoices={(result) => {
                    setYear(result.year);
                    setMonth(result.month);
                    setInvStatus("all");
                    navigateTab("invoice");
                  }}
                  onOpenInvoices={() => setTab("invoice")}
                  onOpenEnrollments={() => setTab("enrollments")}
                  onOpenStudent={openStudentCardById}
                  focusTarget={attendanceFocusTarget}
                  onFocusTargetHandled={() => setAttendanceFocusTarget(null)}
                  t={t}
                />
              )}

              {tab === "invoice" && (
                <InvoicesScreen
                  currentMonthLabel={currentMonthLabel}
                  status={invStatus}
                  query={invQ}
                  loading={loadingInv}
                  items={filteredInvItems}
                  months={uiMonths}
                  invoiceStatusLabel={localizedInvoiceStatusLabel}
                  formatEUR={formatEUR}
                  formatDateTime={formatDateTime}
                  renderInvoiceActionsMenu={(invoice) => renderInvoiceActionsMenu(invoice)}
                  onStatusChange={setInvStatus}
                  onQueryChange={setInvQ}
                  onRefresh={() => void loadInvoices({ syncDrafts: true, showSyncFeedback: true })}
                  onEnsureAllPdfs={() => void onEnsureAllPDFs()}
                  onResetFilters={() => {
                    setInvStatus("all");
                    setInvQ("");
                  }}
                  onOpenAttendance={() => navigateTab("attendance")}
                  onOpenStudent={(studentId) => void openStudentCardById(studentId, { year, month })}
                  onOpenInvoice={(invoiceId) => void onOpenInvoice(invoiceId)}
                  onIssueOne={(invoiceId) => void onIssueOne(invoiceId)}
                  onGeneratePdf={(invoiceId) => void onGeneratePdf(invoiceId)}
                  onDownloadPdf={(invoiceId) => void onDownloadPdf(invoiceId)}
                  onOpenPaymentModal={(invoiceId) => void openPaymentModalForInvoice(invoiceId)}
                  t={t}
                />
              )}

              {tab === "debtors" && (
                <DebtorsScreen
                  loading={debtorsLoading}
                  debtors={debtors}
                  periodInvoices={periodInvoices}
                  onInvoice={onOpenInvoice}
                  activityFilter={debtorActivityFilter}
                  onActivityFilterChange={setDebtorActivityFilter}
                  formatEUR={formatEUR}
                  onRefresh={() => void loadDebtors()}
                  onOpenStudent={(studentId) => void openStudentCardById(studentId, { year, month })}
                  onOpenPaymentForDebtor={openDebtorPaymentModal}
                  onOpenDebtDetails={openDebtDetails}
                  onCopyDebtForDebtorRu={(debtor) => void copyDebtMessageForDebtor(debtor, "ru")}
                  onCopyDebtForDebtorLv={(debtor) => void copyDebtMessageForDebtor(debtor, "lv")}
                  t={t}
                />
              )}

              {tab === "audit" && canViewAuditLog && (
                <AuditScreen
                  loading={auditLoading}
                  items={auditItems}
                  total={auditTotal}
                  page={auditPage}
                  pageSize={auditPageSize}
                  expandedId={auditExpandedId}
                  q={auditQ}
                  actorFilter={auditActorFilter}
                  entityTypeFilter={auditEntityTypeFilter}
                  actionFilter={auditActionFilter}
                  dateFrom={auditDateFrom}
                  dateTo={auditDateTo}
                  onQChange={setAuditQ}
                  onActorFilterChange={setAuditActorFilter}
                  onEntityTypeFilterChange={setAuditEntityTypeFilter}
                  onActionFilterChange={setAuditActionFilter}
                  onDateFromChange={setAuditDateFrom}
                  onDateToChange={setAuditDateTo}
                  onRefresh={() => {
                    setAuditPage(1);
                    void loadAuditLog();
                  }}
                  onResetFilters={resetAuditFilters}
                  onToggleExpanded={(id) =>
                    setAuditExpandedId((current) => (current === id ? null : id))
                  }
                  onPrevPage={() => setAuditPage((page) => Math.max(1, page - 1))}
                  onNextPage={() => setAuditPage((page) => page + 1)}
                  actionLabel={auditActionLabel}
                  t={t}
                />
              )}

              {tab === "settings" && (
                <SettingsScreen
                  uiLocale={uiLocale}
                  canCreateBackups={canCreateBackups}
                  canManageSettings={canManageSettings}
                  canViewInvoiceArchive={canViewInvoiceArchive}
                  creatingBackup={creatingBackup}
                  canManageUsers={canManageUsers}
                  invoiceArchiveLoading={invoiceArchiveLoading}
                  invoiceArchive={invoiceArchive}
                  formatEUR={formatEUR}
                  invoiceStatusLabel={(status) => invoiceStatusLabel(status, t)}
                  invoiceEmailSettingsLoading={invoiceEmailSettingsLoading}
                  savingInvoiceEmailSettings={savingInvoiceEmailSettings}
                  invoiceEmailSettings={invoiceEmailSettings}
                  invoiceEmailSubjectTemplate={invoiceEmailSubjectTemplate}
                  invoiceEmailBodyTemplate={invoiceEmailBodyTemplate}
                  invoiceEmailReplyTo={invoiceEmailReplyTo}
                  usersLoading={usersLoading}
                  users={users}
                  creatingUser={creatingUser}
                  newUserUsername={newUserUsername}
                  newUserPassword={newUserPassword}
                  newUserRole={newUserRole}
                  userDrafts={userDrafts}
                  userPasswordDrafts={userPasswordDrafts}
                  currentSessionUser={currentSessionUser}
                  onLocaleChange={handleLocaleChange}
                  onCreateBackup={createManualBackup}
                  onRefreshInvoiceArchive={loadInvoiceArchive}
                  onSetTab={setTab}
                  onOpenInvoice={onOpenInvoice}
                  onGenerateInvoiceArchivePdf={onGenerateArchivePdf}
                  onInvoiceEmailSubjectTemplateChange={setInvoiceEmailSubjectTemplate}
                  onInvoiceEmailBodyTemplateChange={setInvoiceEmailBodyTemplate}
                  onInvoiceEmailReplyToChange={setInvoiceEmailReplyTo}
                  onSaveInvoiceEmailSettings={handleSaveInvoiceEmailSettings}
                  onResetInvoiceEmailSettings={handleResetInvoiceEmailSettings}
                  onNewUserUsernameChange={setNewUserUsername}
                  onNewUserPasswordChange={setNewUserPassword}
                  onNewUserRoleChange={setNewUserRole}
                  onCreateUser={handleCreateUser}
                  onRefreshUsers={loadUsers}
                  onUserDraftsChange={setUserDrafts}
                  onUserPasswordDraftsChange={setUserPasswordDrafts}
                  onSaveUser={handleSaveUser}
                  onResetUserPassword={handleResetUserPassword}
                  onDeleteUser={handleDeleteUser}
                  t={t}
                />
              )}
            </div>
            {(tab === "students" || studentModalOpen) && (
              <StudentsScreen
                students={filteredStudentList}
                loading={studentLoading}
                query={studentQ}
                statusFilter={studentStatusFilter}
                debtFilter={studentDebtFilter}
                balanceFilter={studentBalanceFilter}
                ageFilter={studentAgeFilter}
                sortOption={studentSortOption}
                hasActiveStudentFilters={hasActiveStudentFilters}
                coursesByStudent={coursesByStudent}
                showList={tab === "students" && !studentCardOpen}
                t={t}
                onQueryChange={setStudentQ}
                onStatusFilterChange={setStudentStatusFilter}
                onDebtFilterChange={setStudentDebtFilter}
                onBalanceFilterChange={setStudentBalanceFilter}
                onAgeFilterChange={setStudentAgeFilter}
                onSortOptionChange={setStudentSortOption}
                onResetStudentFilters={resetStudentFilters}
                onAddStudent={openAddStudent}
                onSelectStudent={openStudentCard}
                formatEUR={formatEUR}
                onPay={(st) => openStudentPayment(st.id, st.fullName, st.debt)}
                studentModalOpen={studentModalOpen}
                editingStudent={Boolean(editingStudent)}
                sfName={sfName}
                sfPersonalCode={sfPersonalCode}
                sfPhone={sfPhone}
                sfEmail={sfEmail}
                sfNote={sfNote}
                sfIsMinor={sfIsMinor}
                sfPayerName={sfPayerName}
                sfPayerRole={sfPayerRole}
                studentDuplicateCheckResult={studentDuplicateCheckResult}
                payerRoleLabel={localizedPayerRoleLabel}
                payerRoleOptions={payerRoleOptions}
                allCourses={allCourses}
                onboardingRows={sfEnrollmentRows}
                onSfNameChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfName(value);
                }}
                onSfPersonalCodeChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfPersonalCode(value);
                }}
                onSfPhoneChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfPhone(value);
                }}
                onSfEmailChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfEmail(value);
                }}
                onSfNoteChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfNote(value);
                }}
                onSfIsMinorChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfIsMinor(value);
                }}
                onSfPayerNameChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfPayerName(value);
                }}
                onSfPayerRoleChange={(value) => {
                  resetStudentDuplicateCheck();
                  setSfPayerRole(value);
                }}
                onAddOnboardingRow={addStudentOnboardingRow}
                onRemoveOnboardingRow={removeStudentOnboardingRow}
                onOnboardingCourseChange={handleStudentOnboardingCourseChange}
                onOnboardingModeChange={handleStudentOnboardingModeChange}
                onOnboardingRowChange={updateStudentOnboardingRow}
                onSaveStudent={() => void saveStudent()}
                onSaveStudentAndAddAnother={() => void saveStudent(false, "save_and_add_another")}
                onOpenExistingDuplicateStudent={(studentId) =>
                  void openExistingDuplicateStudent(studentId)
                }
                onEnrollExistingDuplicateStudent={(student) =>
                  void enrollExistingDuplicateStudent(student)
                }
                onCreateStudentAnyway={() => void saveStudent(true, studentCreateFlow)}
                onCloseStudentModal={() => {
                  resetStudentDuplicateCheck();
                  setStudentCreateFlow("save");
                  setStudentModalOpen(false);
                }}
              />
            )}

            {studentCardOpen && selectedStudentCard && (
              <StudentDetailPanel
                key={selectedStudentCard.id}
                student={selectedStudentCard}
                loading={studentCardLoading}
                balance={studentCardBalance}
                period={studentCardPeriod}
                onPeriodChange={changeStudentCardPeriod}
                openingPayment={openingStudentInvoicePayment}
                onPayInvoice={(invoiceId) =>
                  void openPaymentModalForInvoice(invoiceId, selectedStudentCard.id)
                }
                enrollments={studentCardEnrollments}
                invoices={studentCardMonthInvoices}
                payments={studentCardPayments}
                months={uiMonths}
                locale={uiLocale}
                formatEUR={formatEUR}
                t={t}
                paymentMethodLabel={localizedPaymentMethodLabel}
                invoiceStatusLabel={localizedInvoiceStatusLabel}
                payerRoleLabel={localizedPayerRoleLabel}
                billingModeLabel={localizedBillingModeLabel}
                backLabel={t(
                  studentOrigin.current.tab === "debtors"
                    ? "work.debts"
                    : studentOrigin.current.tab === "payments"
                      ? "work.payments"
                      : "tabs." + studentOrigin.current.tab
                )}
                onBack={closeStudentCard}
                onRetry={() => void refreshStudentCardData(selectedStudentCard.id)}
                onPay={() =>
                  openStudentPayment(
                    selectedStudentCard.id,
                    selectedStudentCard.fullName,
                    studentCardBalance?.debt ?? selectedStudentCard.debt
                  )
                }
                onEditStudent={() => openEditStudent(selectedStudentCard)}
                onAddEnrollment={() => openAddEnrollmentForStudent(selectedStudentCard)}
                onToggleActive={() => void toggleStudentActive(selectedStudentCard)}
                onDeleteStudent={
                  canDeleteStudents ? () => void removeStudent(selectedStudentCard.id) : undefined
                }
                onCopyRu={() => void copyStudentCardDebtMessage("ru")}
                onCopyLv={() => void copyStudentCardDebtMessage("lv")}
                onOpenInvoice={onOpenInvoice}
                onDeletePayment={canDeletePayments ? deleteStudentPayment : undefined}
                deletingPaymentId={studentCardDeletingPaymentId}
                onEndEnrollment={endEnrollmentFromStudentCard}
                onEditEnrollment={openEditEnrollment}
                onUpdateEnrollmentPrice={updateEnrollmentPriceFromStudentCard}
                endingEnrollmentId={endingEnrollmentId}
              />
            )}
            {(tab === "enrollments" || enrModalOpen) && (
              <EnrollmentsScreen
                formOnly={tab !== "enrollments" || studentCardOpen}
                loading={enrLoading}
                enrollments={enrollments}
                studentFilter={enrStudentFilter}
                courseFilter={enrCourseFilter}
                allStudents={allStudents}
                allCourses={allCourses}
                enrollmentCourseOptions={enrollmentCourseOptions}
                billingModeLabel={localizedBillingModeLabel}
                courseTypeLabel={localizedCourseTypeLabel}
                onStudentFilterChange={setEnrStudentFilter}
                onCourseFilterChange={setEnrCourseFilter}
                onAddEnrollment={() => openAddEnrollment()}
                onOpenStudents={() => navigateTab("students")}
                onOpenCourses={() => navigateTab("courses")}
                onOpenStudent={(studentId) => void openStudentCardById(studentId)}
                onEditEnrollment={openEditEnrollment}
                enrollmentModalOpen={enrModalOpen}
                editingEnrollment={editingEnr}
                studentSearch={efStudentSearch}
                studentId={efStudentId}
                studentPickerOpen={efStudentPickerOpen}
                filteredStudents={filteredEnrollmentStudents}
                selectedStudent={selectedEnrollmentStudent}
                enrollmentStudentLocked={enrollmentStudentLocked}
                enrollmentCourseLocked={enrollmentCourseLocked}
                enrollmentSaveLabel={
                  enrollmentOpenAttendanceAfterSave ? t("button.saveAndOpenAttendance") : undefined
                }
                enrollmentCourseId={efCourseId}
                enrollmentMode={efMode}
                enrollmentChargeMaterials={efChargeMaterials}
                enrollmentLessonPriceOverride={efLessonPriceOverride}
                enrollmentSubscriptionLessonPrice={efSubscriptionLessonPrice}
                enrollmentNote={efNote}
                studentComboRef={efStudentComboRef}
                onStudentSearchChange={setEfStudentSearch}
                onStudentIdChange={(value) => setEfStudentId(value ?? 0)}
                onStudentPickerOpenChange={setEfStudentPickerOpen}
                onEnrollmentCourseIdChange={handleEnrollmentCourseIdChange}
                onEnrollmentModeChange={handleEnrollmentModeChange}
                onEnrollmentChargeMaterialsChange={setEfChargeMaterials}
                onEnrollmentLessonPriceOverrideChange={setEfLessonPriceOverride}
                onEnrollmentSubscriptionLessonPriceChange={setEfSubscriptionLessonPrice}
                onEnrollmentNoteChange={setEfNote}
                onSaveEnrollment={() => void saveEnrollment()}
                onCloseEnrollmentModal={() => {
                  setEnrModalOpen(false);
                  setEnrollmentStudentLocked(false);
                  setEnrollmentCourseLocked(false);
                  setEnrollmentOpenAttendanceAfterSave(false);
                }}
                t={t}
              />
            )}
          </AppShell>
          {releaseNotice.snapshot.open && releaseContent && (
            <ReleaseNoticeModal
              content={releaseContent}
              onClose={() => releaseNotice.controller?.close()}
              t={t}
            />
          )}

          {paymentModalOpen && (
            <PaymentModal
              error={paymentError}
              max={paymentReference?.remaining}
              method={paymentMethod}
              date={paymentDate}
              onMethodChange={setPaymentMethod}
              onDateChange={setPaymentDate}
              studentName={paymentStudentName}
              invoiceLabel={paymentReference?.label}
              remaining={paymentReference && formatEUR(paymentReference.remaining)}
              amount={paymentAmount}
              saving={paymentSaving}
              note={paymentNote}
              onAmountChange={setPaymentAmount}
              onNoteChange={setPaymentNote}
              onCancel={closePaymentModal}
              onSubmit={() => void handleCreatePayment()}
              t={t}
            />
          )}

          {invoiceDetailsOpen && selectedInv && (
            <InvoiceDetailsModal
              invoice={selectedInv}
              summary={invSummary}
              months={uiMonths}
              invoiceStatusLabel={localizedInvoiceStatusLabel}
              formatEUR={formatEUR}
              formatHoursValue={formatHoursValue}
              formatDateTime={formatDateTime}
              pdfReady={selectedInvPdfReady}
              onOpenStudent={(studentId) => void openStudentCardById(studentId, selectedInv)}
              onIssue={(invoiceId) => void onIssueOne(invoiceId)}
              onGeneratePdf={(invoiceId) => void onGeneratePdf(invoiceId)}
              onDownloadPdf={(invoiceId) => void onDownloadPdf(invoiceId)}
              onSendEmail={(invoiceId) => void onPreviewInvoiceEmail(invoiceId)}
              onAddPayment={() => openPaymentModal(selectedInv, invSummary)}
              onReopenToDraft={(invoiceId) => void onReopenToDraft(invoiceId)}
              onClose={() => setInvoiceDetailsOpen(false)}
              canSendEmail={Boolean(sessionCapabilities.emailSend)}
              t={t}
            />
          )}

          {ensureAllPDFsResult && (
            <InvoiceEnsureAllPDFsModal
              result={ensureAllPDFsResult}
              months={uiMonths}
              invoiceStatusLabel={localizedInvoiceStatusLabel}
              onClose={() => setEnsureAllPDFsResult(null)}
              t={t}
            />
          )}

          <InvoiceEmailModal
            isOpen={invoiceEmailDraft !== null}
            to={invoiceEmailDraft?.to ?? ""}
            subject={invoiceEmailDraft?.subject ?? ""}
            body={invoiceEmailDraft?.body ?? ""}
            attachmentFilename={invoiceEmailDraft?.attachmentFilename ?? ""}
            sending={invoiceEmailSending}
            onToChange={(value) =>
              setInvoiceEmailDraft((current) => (current ? { ...current, to: value } : current))
            }
            onSubjectChange={(value) =>
              setInvoiceEmailDraft((current) =>
                current ? { ...current, subject: value } : current
              )
            }
            onBodyChange={(value) =>
              setInvoiceEmailDraft((current) => (current ? { ...current, body: value } : current))
            }
            onCancel={closeInvoiceEmailModal}
            onSubmit={() => void onSendInvoiceEmail()}
            t={t}
          />

          {debtDetailsOpen && selectedDebtor && (
            <DebtDetailsModal
              debtor={selectedDebtor}
              details={debtDetails}
              loading={debtDetailsLoading}
              months={uiMonths}
              invoiceStatusLabel={localizedInvoiceStatusLabel}
              formatEUR={formatEUR}
              onOpenStudent={(studentId) => void openStudentCardById(studentId, { year, month })}
              onRecordPayment={openPaymentFromDebtDetails}
              onCopyRu={() => void copyDebtMessage("ru")}
              onCopyLv={() => void copyDebtMessage("lv")}
              onClose={() => setDebtDetailsOpen(false)}
              t={t}
            />
          )}

          {openInvoiceMenu && invoiceMenuPosition && openInvoiceMenuItems.length > 0 && (
            <div
              ref={invoiceMenuRef}
              className={`invoiceActionsMenuPanel ${invoiceMenuPosition.openUpward ? "invoiceActionsMenuPanelUpward" : ""}`}
              role="menu"
              id="invoice-actions-menu"
              aria-labelledby={`invoice-menu-trigger-${openInvoiceMenu.kind}-${openInvoiceMenu.invoiceId}`}
              onKeyDown={(event) => {
                if (event.key === "Escape" || event.key === "Tab") {
                  if (event.key === "Escape") event.preventDefault();
                  event.stopPropagation();
                  closeInvoiceMenu();
                  return;
                }
                const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
                if (!keys.includes(event.key)) return;
                event.preventDefault();
                const items = [
                  ...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
                ];
                const current = items.indexOf(document.activeElement as HTMLButtonElement);
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? items.length - 1
                      : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
                        items.length;
                items[next]?.focus();
              }}
              onMouseDown={(event) => {
                event.stopPropagation();
              }}
              style={{
                position: "fixed",
                top: invoiceMenuPosition.top,
                left: invoiceMenuPosition.left,
                width: invoiceMenuPosition.width,
                maxHeight: invoiceMenuPosition.maxHeight,
              }}
            >
              {openInvoiceMenuItems.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="invoiceActionsMenuItem"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => {
                    closeInvoiceMenu();
                    item.onClick();
                  }}
                >
                  {item.icon && <ControlIcon name={item.icon} />}
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </TableSortProvider>
      )}
    </div>
  );
}
