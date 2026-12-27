import { getTransport, type JournalDecisions, type JournalPrepareRequest, type JournalPreview, type Row } from "./api";
export type { Row } from "./api";

function normalizeCourseId(courseId?: number): number | undefined {
  return typeof courseId === "number" && courseId > 0 ? courseId : undefined;
}

export async function previewJournalImport(
  file: File,
  teacherId: number,
  year: number,
  month: number,
  signal?: AbortSignal
) {
  const transport = await getTransport();
  return transport.previewJournalImport(file, teacherId, year, month, signal);
}

export async function rematchJournalImport(preview: JournalPreview, decisions: JournalDecisions, signal?: AbortSignal) {
  const transport = await getTransport();
  return transport.rematchJournalImport(preview, decisions, signal);
}

export async function searchJournalStudents(teacherId: number, query: string, offset: number, signal?: AbortSignal) {
  const transport = await getTransport();
  return transport.searchJournalStudents(teacherId, query, offset, signal);
}

export async function fetchRows(year: number, month: number, courseId?: number): Promise<Row[]> {
  const cid = normalizeCourseId(courseId);
  const transport = await getTransport();
  return transport.fetchAttendanceRows(year, month, cid);
}

export async function saveHours(
  studentId: number,
  courseId: number,
  year: number,
  month: number,
  hours: number
): Promise<void> {
  const transport = await getTransport();
  return transport.saveAttendanceHours(studentId, courseId, year, month, hours);
}

export async function deleteEnrollment(enrollmentId: number, version: number) {
  const transport = await getTransport();
  return transport.deleteEnrollment(enrollmentId, version);
}

export async function prepareJournalImport(file: File, teacherId: number, year: number, month: number, review: JournalPrepareRequest, signal?: AbortSignal) {
  const transport = await getTransport();
  return transport.prepareJournalImport(file, teacherId, year, month, review, signal);
}

export async function applyJournalImport(importId: string) {
  const transport = await getTransport();
  return transport.applyJournalImport(importId, true);
}
