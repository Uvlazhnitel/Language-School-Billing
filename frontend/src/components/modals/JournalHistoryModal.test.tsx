import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "../../lib/i18n";
import type { JournalHistoryDetail } from "../../lib/api/journalHistory";
import {
  JournalHistoryDetailView,
  JournalHistoryModal,
  JournalHistoryTable,
} from "./JournalHistoryModal";

const t = createTranslator("en-US");
const detail: JournalHistoryDetail = {
  importId: "synthetic-import",
  teacherId: 1,
  teacherName: "Example teacher",
  year: 2026,
  month: 9,
  status: "applied",
  sourceType: "photo",
  photoCount: 2,
  createdAt: "2026-09-10T00:00:00Z",
  appliedAt: "2026-09-11T00:00:00Z",
  administrator: "Synthetic admin",
  processedStudents: 2,
  studentHours: 2.75,
  provisionalTeacherHours: 2,
  teacherHoursStatus: "confirmed",
  sourceTeacherHours: 2,
  sourceGroupHours: 2,
  sourceIndividualHours: 0,
  sourceProvisional: false,
  counts: { created: 2, draftCreated: 2 },
  blocks: [
    {
      sourceSheet: "photo:demo",
      sourceLabel: "Synthetic page",
      sourceStartRow: 1,
      courseName: "Example course",
      courseId: 1,
      lessonType: "group",
      teacherHours: 2,
      provisional: false,
      lessonColumns: [
        { date: "2026-09-01", sourceColumn: 1 },
        { date: "2026-09-01", sourceColumn: 2 },
      ],
      students: [
        {
          rawName: "Example learner",
          studentId: 1,
          studentName: "Matched learner",
          sourceRow: 1,
          totalHours: 1.5,
          excluded: false,
          billingExcluded: true,
          billingExclusionReason: "Locked invoice",
          attendanceEntries: [
            { date: "2026-09-01", sourceColumn: 1, hours: 1.5 },
            { date: "2026-09-01", sourceColumn: 2, hours: 0 },
          ],
        },
      ],
    },
  ],
  pairs: [
    {
      studentId: 1,
      courseId: 1,
      studentName: "Matched learner",
      courseName: "Example course",
      lessonType: "group",
      billingMode: "subscription",
      importedHours: 1.5,
      existingQuantity: 3,
      finalQuantity: null,
      difference: null,
      status: "excluded",
      invoiceStatus: "issued",
      issues: [],
      decision: {
        complete: true,
        overlapConfirmed: false,
        zeroConfirmed: false,
        subscriptionQuantity: null,
        subscriptionConfirmed: false,
        excluded: true,
        exclusionReason: "Locked invoice",
      },
    },
  ],
  invoices: [
    {
      studentId: 2,
      studentName: "Second learner",
      action: "create",
      beforeTotalCents: null,
      afterTotalCents: 2500,
      beforeLines: [],
      afterLines: [{ description: "Course", qty: 1.25, amountCents: 2500, unitPriceCents: 2000 }],
    },
  ],
  warnings: [{ code: "missingFooter", sourceSheet: "Synthetic page", state: "acknowledged" }],
  photos: {
    images: [
      { filename: "one.png", included: true },
      { filename: "two.png", included: false, exclusionReason: "Duplicate" },
    ],
    usage: { model: "mock", requests: 2, inputTokens: 200, outputTokens: 60 },
    pages: [
      {
        filename: "two.png",
        status: "failed",
        confirmed: false,
        excluded: true,
        reason: "Duplicate",
        incomplete: null,
        exclusions: [],
      },
    ],
    overlapCount: 0,
    overlapsConfirmed: false,
  },
};

describe("journal import history", () => {
  it("initializes the selected reporting period and defaults to applied imports", () => {
    const markup = renderToStaticMarkup(
      <JournalHistoryModal year={2026} month={9} locale="en-US" t={t} onClose={vi.fn()} />
    );
    expect(markup).toContain('value="applied" selected="">Applied');
    expect(markup).toContain('value="9" selected="">September');
    expect(markup).toContain('value="2026"');
    expect(markup).toContain("Prepared, awaiting application");
  });
  it("shows stored results, distinct lesson columns, exclusions and recognition usage without mutation actions", () => {
    const markup = renderToStaticMarkup(
      <JournalHistoryDetailView detail={detail} locale="en-US" t={t} />
    );
    expect(markup).toContain("Included in confirmed teacher hours");
    expect(markup).toContain("Matched learner");
    expect(markup).toContain("Locked invoice");
    expect(markup).toContain("Explicitly acknowledged");
    expect(markup).toContain("Column 1");
    expect(markup).toContain("Column 2");
    expect(markup).toContain("€25.00");
    expect(markup).toContain("Input tokens");
    expect(markup).toContain("Duplicate");
    expect(markup).toContain("The original workbook or photos are not retained");
    expect(markup).not.toContain("Apply import");
    expect(markup).not.toContain("Delete");
  });
  it("displays incomplete old records and prepared status without inventing totals", () => {
    const old = {
      ...detail,
      status: "prepared",
      appliedAt: undefined,
      teacherHoursStatus: undefined,
      studentHours: null,
      processedStudents: null,
      blocks: null,
      pairs: null,
      invoices: null,
      warnings: null,
      counts: null,
      photos: undefined,
    };
    const markup = renderToStaticMarkup(
      <JournalHistoryDetailView detail={old} locale="en-US" t={t} />
    );
    expect(markup).toContain("Unavailable");
    expect(markup).toContain("have not been applied by this record");
    expect(markup).toContain("—");
    expect(markup).not.toContain("€25.00");
    const list = renderToStaticMarkup(
      <JournalHistoryTable rows={[old]} locale="en-US" t={t} onOpen={vi.fn()} />
    );
    expect(list).toContain("Prepared, awaiting application");
    expect(list).not.toContain("Included in confirmed teacher hours");
  });
  it.each(["en-US", "lv-LV", "ru-RU"] as const)(
    "localizes history and discard controls in %s",
    (locale) => {
      const translate = createTranslator(locale);
      for (const key of [
        "journal.history.title",
        "journal.history.status.prepared",
        "journal.history.unavailable",
        "journal.history.retained",
        "journal.history.teacherHours.confirmed",
        "journal.discardReview",
        "journal.changeJournal",
      ])
        expect(translate(key)).not.toBe(key);
    }
  );
});
