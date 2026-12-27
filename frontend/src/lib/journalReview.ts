import type {
  JournalBlock,
  JournalBlockDecision,
  JournalBlockKey,
  JournalDecisions,
  JournalStudentDecision,
} from "./api";

export function sameJournalBlock(a: JournalBlockKey, b: JournalBlockKey) {
  return a.sourceSheet === b.sourceSheet && a.sourceStartRow === b.sourceStartRow;
}

export function journalBlockKey(block: JournalBlockKey) {
  return JSON.stringify([block.sourceSheet, block.sourceStartRow]);
}

export function emptyJournalDecisions(): JournalDecisions {
  return { blocks: [], acknowledgedWarnings: [] };
}

function updateBlock(
  decisions: JournalDecisions,
  block: JournalBlockKey,
  update: (previous: JournalBlockDecision) => JournalBlockDecision
): JournalDecisions {
  const previous = decisions.blocks.find((item) => sameJournalBlock(item, block));
  const next = update(
    previous ?? { sourceSheet: block.sourceSheet, sourceStartRow: block.sourceStartRow }
  );
  return {
    ...decisions,
    blocks: [...decisions.blocks.filter((item) => !sameJournalBlock(item, block)), next],
  };
}

export function chooseJournalCourse(
  decisions: JournalDecisions,
  block: JournalBlockKey,
  courseId?: number
) {
  return updateBlock(decisions, block, (previous) => ({ ...previous, courseId }));
}

export function updateJournalStudent(
  decisions: JournalDecisions,
  block: JournalBlockKey,
  sourceRow: number,
  patch: Partial<Omit<JournalStudentDecision, "sourceRow">>
) {
  return updateBlock(decisions, block, (previous) => {
    const students = previous.students ?? [];
    const current = students.find((student) => student.sourceRow === sourceRow);
    return {
      ...previous,
      students: [
        ...students.filter((student) => student.sourceRow !== sourceRow),
        { ...current, sourceRow, ...patch },
      ],
    };
  });
}

export function acknowledgeJournalWarning(
  decisions: JournalDecisions,
  id: string,
  acknowledged: boolean
): JournalDecisions {
  return {
    ...decisions,
    acknowledgedWarnings: acknowledged
      ? [...new Set([...decisions.acknowledgedWarnings, id])]
      : decisions.acknowledgedWarnings.filter((warning) => warning !== id),
  };
}

export function journalRowHasIncompleteHours(
  block: JournalBlock,
  student: JournalBlock["students"][number]
) {
  return (
    !block.lessonColumns.length ||
    student.attendanceEntries.some((entry) => entry.hours == null) ||
    student.warnings.some(
      (warning) => warning.code === "attendanceWithoutDate" || warning.code === "invalidAttendance"
    )
  );
}
