import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { JournalPreview } from "../../lib/api";
import { createTranslator } from "../../lib/i18n";
import { JournalImportModal, JournalPreviewContent } from "./JournalImportModal";

const t = createTranslator("en-US");

const preview: JournalPreview = {
  teacherId: 7,
  year: 2026,
  month: 9,
  sourceFilename: "test.xlsx",
  summary: {
    blockCount: 1,
    groupBlocks: 1,
    individualBlocks: 0,
    studentRows: 2,
    studentHours: 2.25,
    teacherHours: 1.5,
    provisional: true,
  },
  warnings: [],
  blocks: [
    {
      sourceSheet: "Example sheet",
      sourceStartRow: 2,
      lessonType: "group",
      lessonColumns: [
        { date: "2026-09-04", sourceColumn: 2 },
        { date: "2026-09-04", sourceColumn: 4 },
      ],
      students: [
        {
          rawName: "Example Student",
          sourceRow: 3,
          attendanceEntries: [
            { date: "2026-09-04", sourceColumn: 2, hours: 1.5 },
            { date: "2026-09-04", sourceColumn: 4, hours: null },
          ],
          totalHours: 1.5,
          warnings: [
            {
              code: "invalidAttendance",
              sourceSheet: "Example sheet",
              sourceRow: 3,
              sourceColumn: 4,
              rawValue: "0.3",
            },
          ],
        },
        {
          rawName: "Another Student",
          sourceRow: 4,
          attendanceEntries: [
            { date: "2026-09-04", sourceColumn: 2, hours: 0.75 },
            { date: "2026-09-04", sourceColumn: 4, hours: 0 },
          ],
          totalHours: 0.75,
          warnings: [],
        },
      ],
      teacherHours: 1.5,
      provisional: true,
      warnings: [],
    },
  ],
};

describe("journal import preview", () => {
  it("initializes the existing modal with the reporting period and XLSX selection", () => {
    const markup = renderToStaticMarkup(
      <JournalImportModal year={2026} month={9} locale="en-US" t={t} onClose={vi.fn()} />
    );
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('value="2026"');
    expect(markup).toContain('value="9" selected="">September');
    expect(markup).toContain('accept=".xlsx,');
    expect(markup).toContain("does not save attendance");
    expect(markup).toContain("Preview journal");
    expect(markup).toContain("Cancel");
    expect(markup).not.toContain("Apply Import");
  });

  it("shows source block, repeated dates in separate columns, totals, zeroes and invalid cells", () => {
    const markup = renderToStaticMarkup(
      <JournalPreviewContent preview={preview} locale="en-US" t={t} />
    );
    expect(markup).toContain("Example sheet");
    expect(markup).toContain("Block 1 · Group");
    expect(markup).toContain("Example Student");
    expect(markup).toContain("Another Student");
    expect(markup).toContain("<details");
    expect(markup.match(/dateTime="2026-09-04"/gi)).toHaveLength(2);
    expect(markup).toContain("<small>B</small>");
    expect(markup).toContain("<small>D</small>");
    expect(markup).toContain("2.25");
    expect(markup).toContain("1.5");
    expect(markup).toContain(">0</td>");
    expect(markup).toContain("Invalid attendance value");
    expect(markup).toContain("Example sheet · D3");
    expect(markup).toContain("<code>0.3</code>");
    expect(markup).toContain("Totals are provisional");
    expect(markup).not.toContain("Apply Import");
  });

  it("provides localized warning and error messages in every supported locale", () => {
    for (const locale of ["en-US", "ru-RU", "lv-LV"] as const) {
      const translate = createTranslator(locale);
      for (const key of [
        "import",
        "preview",
        "provisionalNotice",
        "error.invalidWorkbook",
        "error.invalidUpload",
        "error.unsupportedStructure",
        "error.limitExceeded",
        "error.invalidFileType",
        "error.invalidPeriod",
        "error.invalidTeacher",
        "error.permission",
        "error.requestFailed",
        "warning.missingTotalHeader",
        "warning.invalidDate",
        "warning.invalidAttendance",
        "warning.attendanceWithoutDate",
        "warning.missingName",
        "warning.invalidName",
        "warning.duplicateName",
        "warning.noStudents",
        "warning.noLessonDates",
        "warning.missingFooter",
        "warning.unexpectedIndividualRows",
        "warning.inconsistentTotal",
        "warning.unexpectedCell",
        "warning.unsupportedSheet",
      ]) {
        expect(translate(`journal.${key}`)).not.toBe(`journal.${key}`);
      }
    }
  });
});

// Matching results remain an additive layer over the Stage 1 preview.
describe("journal matching review", () => {
  const result = {
    blocks: [
      {
        sourceSheet: "Example sheet",
        sourceStartRow: 2,
        lessonType: "group" as const,
        courseId: 11,
        courseStatus: "matched" as const,
        candidates: [
          {
            id: 11,
            name: "English A2",
            type: "group" as const,
            isActive: true,
            validEnrollments: 1,
            belongsToTeacher: true,
          },
        ],
        ready: false,
        excluded: false,
        warnings: [],
        parsingWarnings: [
          {
            id: "row-3-invalid",
            warning: preview.blocks[0].students[0].warnings[0],
            blocking: true,
            resolved: false,
            canAcknowledge: false,
            acknowledged: false,
          },
        ],
        students: [
          {
            sourceRow: 3,
            rawName: "Example Student",
            studentId: 7,
            displayName: "Example Student",
            status: "matched" as const,
            candidates: [
              { id: 7, displayName: "Example Student", isActive: true, teacherCourses: [] },
            ],
            candidateCount: 1,
            excluded: false,
            enrollment: {
              status: "valid" as const,
              enrollmentId: 17,
              billingMode: "per_lesson" as const,
            },
            warnings: [],
          },
          {
            sourceRow: 4,
            rawName: "Another Student",
            status: "ambiguous" as const,
            candidates: [
              { id: 8, displayName: "Another Student", isActive: true, teacherCourses: [] },
            ],
            candidateCount: 1,
            excluded: false,
            enrollment: { status: "unresolved" as const },
            warnings: [],
          },
        ],
      },
    ],
    parsingWarnings: [],
    summary: {
      matchedStudents: 1,
      studentsRequiringReview: 2,
      matchedBlocks: 1,
      blocksRequiringCourseSelection: 0,
      enrollmentIssues: 0,
      parsingWarningsRequiringReview: 1,
      excludedStudents: 0,
      includedStudents: 2,
      ready: false,
    },
  };
  function matchingState(resultValue = result, loading = false) {
    return {
      result: resultValue,
      decisions: { blocks: [], acknowledgedWarnings: [] },
      loading,
      error: null,
      start: vi.fn(),
      reset: vi.fn(),
      change: vi.fn(),
      retry: vi.fn(),
    };
  }
  it("renders candidates, review state, enrollment compatibility and the original warning", () => {
    const markup = renderToStaticMarkup(
      <JournalPreviewContent preview={preview} locale="en-US" t={t} matching={matchingState()} />
    );
    expect(markup).toContain("Matching summary");
    expect(markup).toContain("Review required before attendance import");
    expect(markup).toContain("English A2");
    expect(markup).toContain("Matched student · Example Student");
    expect(markup).toContain("Valid enrollment");
    expect(markup).toContain("Choose student");
    expect(markup).toContain("Search student");
    expect(markup).toContain("Exclude row");
    expect(markup).toContain("Known hours (incomplete)");
    expect(markup).toContain("Blocking warning");
    expect(markup).toContain("Example sheet · D3");
    expect(markup).toContain("<code>0.3</code>");
    expect(markup).not.toContain("Apply Import");
  });

  it("never advertises readiness from a stale matching result while a correction is pending", () => {
    const ready = { ...result, summary: { ...result.summary, ready: true } };
    const markup = renderToStaticMarkup(
      <JournalPreviewContent
        preview={preview}
        locale="en-US"
        t={t}
        matching={matchingState(ready, true)}
      />
    );
    expect(markup).toContain("Checking matches…");
    expect(markup).not.toContain("Ready for the future attendance import stage");
  });

  it("has matching labels in all supported locales", () => {
    for (const locale of ["en-US", "ru-RU", "lv-LV"] as const) {
      const translate = createTranslator(locale);
      for (const key of [
        "summary",
        "ready",
        "notReady",
        "student.ambiguous",
        "course.no_compatible_course",
        "enrollment.valid",
        "enrollment.inactive",
        "warning.overlappingBlocks",
        "warning.wrongTeacher",
        "exclusionReason",
        "acknowledge",
      ]) {
        expect(translate(`journal.match.${key}`)).not.toBe(`journal.match.${key}`);
      }
    }
  });
});
