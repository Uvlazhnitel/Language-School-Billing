import { describe, expect, it, vi } from "vitest";
import type { JournalApplyResult, JournalMatchingResult } from "./api";
import {
  canReviewJournal,
  expectedJournalMatches,
  refreshAfterJournalImport,
} from "./journalApply";
import { AttendanceEditor } from "./attendanceEditor";
import { attendanceRow } from "./attendanceFixture";

function matching(): JournalMatchingResult {
  return {
    blocks: [
      {
        sourceSheet: "Example",
        sourceStartRow: 1,
        lessonType: "group",
        courseId: 10,
        courseStatus: "matched",
        candidates: [],
        warnings: [],
        parsingWarnings: [],
        ready: false,
        excluded: false,
        students: [
          {
            sourceRow: 2,
            rawName: "Example Student",
            studentId: 1,
            status: "matched",
            candidates: [],
            candidateCount: 1,
            excluded: false,
            enrollment: { status: "valid", enrollmentId: 1, billingMode: "per_lesson" },
            warnings: [{ code: "overlappingBlocks" }],
          },
        ],
      },
    ],
    parsingWarnings: [],
    summary: {
      ready: false,
      includedStudents: 1,
      excludedStudents: 0,
      matchedStudents: 1,
      matchedBlocks: 1,
      studentsRequiringReview: 1,
      blocksRequiringCourseSelection: 0,
      enrollmentIssues: 0,
      parsingWarningsRequiringReview: 0,
    },
  };
}

describe("confirmed journal review", () => {
  it("allows explicit cross-block overlap review and preserves the exact source identities", () => {
    const source = matching();
    expect(canReviewJournal(source)).toBe(true);
    expect(expectedJournalMatches(source)).toEqual([
      {
        sourceSheet: "Example",
        sourceStartRow: 1,
        courseId: 10,
        students: [{ sourceRow: 2, studentId: 1, excluded: false }],
      },
    ]);
    source.blocks[0].students[0].warnings = [{ code: "duplicateStudent" }];
    expect(canReviewJournal(source)).toBe(false);
    source.blocks[0].students[0].warnings = [];
    source.blocks[0].students[0].enrollment.status = "inactive";
    expect(canReviewJournal(source)).toBe(false);
  });

  it("refreshes the imported Attendance period, invalidates invoice data and never saves manual quantities", async () => {
    const row = attendanceRow({ hours: 3.25, hasRecord: true });
    const save = vi.fn();
    const editor = new AttendanceEditor(2026, 9, save, () => "invalid");
    editor.snapshot = { rows: [row], entries: {}, loading: false };
    const load = vi.fn(async () => [attendanceRow({ hours: 1.5, hasRecord: true })]);
    const invalidate = vi.fn();
    const result: JournalApplyResult = {
      importId: "test",
      year: 2026,
      month: 9,
      alreadyApplied: false,
      provisionalTeacherHours: 2,
      summary: {
        created: 0,
        updated: 1,
        unchanged: 0,
        blocked: 0,
        excluded: 0,
        pending: 0,
        excludedSourceRows: 0,
        draftCreated: 0,
        draftUpdated: 1,
        draftRemoved: 0,
        draftUnchanged: 0,
        draftNoLines: 0,
      },
    };
    let reload: Promise<void> | undefined;
    refreshAfterJournalImport(
      result,
      editor,
      () => {
        reload = editor.load(load);
      },
      invalidate
    );
    await reload;
    expect(load).toHaveBeenCalledWith(2026, 9);
    expect(editor.snapshot.rows[0].hours).toBe(1.5);
    expect(save).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith(result);
    const refreshOther = vi.fn();
    refreshAfterJournalImport({ ...result, month: 10 }, editor, refreshOther, invalidate);
    expect(refreshOther).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledTimes(2);
  });
});
