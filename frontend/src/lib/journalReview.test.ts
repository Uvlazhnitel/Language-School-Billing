import { describe, expect, it } from "vitest";
import {
  acknowledgeJournalWarning,
  chooseJournalCourse,
  emptyJournalDecisions,
  sameJournalBlock,
  updateJournalStudent,
} from "./journalReview";

const block = { sourceSheet: "Group", sourceStartRow: 1 };
const other = { sourceSheet: "Individual", sourceStartRow: 1 };

describe("journal review decisions", () => {
  it("retains manual student selections, exclusions and independent block choices", () => {
    const initial = emptyJournalDecisions();
    const student = updateJournalStudent(initial, block, 2, { studentId: 7 });
    const course = chooseJournalCourse(student, block, 11);
    const excluded = updateJournalStudent(course, block, 3, {
      excluded: true,
      exclusionReason: "Repeated row",
    });
    const changed = chooseJournalCourse(excluded, other, 12);
    expect(initial.blocks).toEqual([]);
    expect(changed.blocks.find((decision) => sameJournalBlock(decision, block))).toEqual({
      ...block,
      courseId: 11,
      students: [
        { sourceRow: 2, studentId: 7 },
        { sourceRow: 3, excluded: true, exclusionReason: "Repeated row" },
      ],
    });
    expect(changed.blocks.find((decision) => sameJournalBlock(decision, other))?.courseId).toBe(12);
    const restored = updateJournalStudent(changed, block, 3, {
      excluded: false,
      exclusionReason: "",
    });
    expect(
      restored.blocks.find((decision) => sameJournalBlock(decision, block))?.students?.[0].studentId
    ).toBe(7);
  });

  it("distinguishes explicit clearing from automatic matching and preserves warning acknowledgement", () => {
    const cleared = updateJournalStudent(
      chooseJournalCourse(emptyJournalDecisions(), block, 0),
      block,
      2,
      { studentId: 0 }
    );
    expect(JSON.parse(JSON.stringify(cleared)).blocks[0]).toMatchObject({
      courseId: 0,
      students: [{ studentId: 0 }],
    });
    const automatic = updateJournalStudent(
      chooseJournalCourse(cleared, block, undefined),
      block,
      2,
      { studentId: undefined }
    );
    expect(JSON.parse(JSON.stringify(automatic)).blocks[0]).not.toHaveProperty("courseId");
    expect(JSON.parse(JSON.stringify(automatic)).blocks[0].students[0]).not.toHaveProperty(
      "studentId"
    );
    const once = acknowledgeJournalWarning(automatic, "warning-1", true);
    const twice = acknowledgeJournalWarning(once, "warning-1", true);
    expect(twice.acknowledgedWarnings).toEqual(["warning-1"]);
    expect(acknowledgeJournalWarning(twice, "warning-1", false).acknowledgedWarnings).toEqual([]);
  });
});
