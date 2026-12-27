import type {
  JournalApplyResult,
  JournalMatchingResult,
  JournalPrepareRequest,
  JournalPairReview,
} from "./api";

export function canReviewJournal(result: JournalMatchingResult | null): boolean {
  if (
    !result ||
    !result.summary.includedStudents ||
    result.parsingWarnings.some((warning) => !warning.resolved)
  )
    return false;
  return result.blocks.every(
    (block) =>
      (block.excluded || block.courseStatus === "matched") &&
      block.warnings.length === 0 &&
      block.parsingWarnings.every((warning) => warning.resolved) &&
      block.students.every((student) =>
        student.excluded
          ? Boolean(student.exclusionReason?.trim()) && student.warnings.length === 0
          : student.status === "matched" &&
            student.enrollment.status === "valid" &&
            student.warnings.every((warning) => warning.code === "overlappingBlocks")
      )
  );
}

export function expectedJournalMatches(
  result: JournalMatchingResult
): JournalPrepareRequest["expectedMatches"] {
  return result.blocks.map((block) => ({
    sourceSheet: block.sourceSheet,
    sourceStartRow: block.sourceStartRow,
    courseId: block.courseId ?? 0,
    students: block.students.map((student) => ({
      sourceRow: student.sourceRow,
      studentId: student.studentId ?? 0,
      excluded: student.excluded,
    })),
  }));
}

export function journalPairKey(pair: Pick<JournalPairReview, "studentId" | "courseId">) {
  return `${pair.studentId}:${pair.courseId}`;
}

// The current period can be refreshed immediately. A different imported period
// is loaded by the screen when the administrator closes the result.
export function refreshAfterJournalImport(
  result: JournalApplyResult,
  current: { year: number; month: number },
  refreshAttendance: () => void,
  invalidateInvoices: (result: JournalApplyResult) => void
) {
  if (result.year === current.year && result.month === current.month) refreshAttendance();
  invalidateInvoices(result);
}
