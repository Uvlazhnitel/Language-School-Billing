import { useEffect, useRef, useState } from "react";
import type {
  JournalBlock,
  JournalBlockMatch,
  JournalDecisions,
  JournalMatchWarning,
  JournalStudentCandidate,
  JournalStudentDecision,
  JournalStudentMatch,
  JournalStudentSearch,
} from "../../lib/api";
import type { JournalMatchingState } from "../../hooks/useJournalMatching";
import { searchJournalStudents } from "../../lib/attendance";
import type { TranslateFn } from "../../lib/i18n";
import {
  chooseJournalCourse,
  journalRowHasIncompleteHours,
  sameJournalBlock,
  updateJournalStudent,
} from "../../lib/journalReview";

type UpdateDecisions = (update: (previous: JournalDecisions) => JournalDecisions) => void;

function studentLabel(candidate: JournalStudentCandidate, t: TranslateFn) {
  const courses = candidate.teacherCourses.map((course) =>
    course.courseActive && course.enrollmentActive
      ? course.name
      : `${course.name} (${t("journal.match.inactive")})`
  );
  return [
    candidate.displayName,
    `#${candidate.id}`,
    ...courses,
    ...(!candidate.isActive ? [t("journal.match.inactive")] : []),
  ].join(" · ");
}

export function MatchingWarnings({
  warnings,
  t,
  sourceLabels,
}: {
  warnings: JournalMatchWarning[];
  sourceLabels?: Record<string, string>;
  t: TranslateFn;
}) {
  if (!warnings.length) return null;
  return (
    <ul className="journalMatchWarnings">
      {warnings.map((warning, index) => (
        <li key={`${warning.code}-${index}`}>
          {t(`journal.match.warning.${warning.code}`)}
          {warning.relatedBlocks?.map((block) => (
            <span key={`${block.sourceSheet}-${block.sourceStartRow}`}>
              {" · "}
              {sourceLabels?.[block.sourceSheet] ?? block.sourceSheet} {t("journal.row", { row: block.sourceStartRow })}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

function JournalStudentSearchControl({
  teacherId,
  t,
  onPick,
  onClose,
  disabled,
}: {
  teacherId: number;
  t: TranslateFn;
  onPick: (candidate: JournalStudentCandidate) => void;
  onClose: () => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<JournalStudentSearch | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function search(offset: number) {
    if (!query.trim()) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(false);
    try {
      const page = await searchJournalStudents(teacherId, query.trim(), offset, controller.signal);
      if (!controller.signal.aborted) {
        setResult((previous) =>
          offset > 0 && previous
            ? { ...page, candidates: [...previous.candidates, ...page.candidates] }
            : page
        );
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className="journalStudentSearch">
      <div className="journalMatchActions">
        <input
          type="search"
          aria-label={t("journal.match.searchStudent")}
          placeholder={t("journal.match.searchPlaceholder")}
          value={query}
          maxLength={128}
          onChange={(event) => {
            request.current?.abort();
            setQuery(event.target.value);
            setResult(null);
            setLoading(false);
            setError(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void search(0);
            }
          }}
        />
        <button
          type="button"
          disabled={!query.trim() || loading || disabled}
          onClick={() => void search(0)}
        >
          {loading ? t("label.loading") : t("journal.match.search")}
        </button>
        <button type="button" onClick={onClose}>
          {t("button.cancel")}
        </button>
      </div>
      {error && (
        <p className="formHint formHintError" role="alert">
          {t("journal.match.searchError")}
        </p>
      )}
      {result && result.total === 0 && (
        <p className="formHint">{t("journal.match.noSearchResults")}</p>
      )}
      {result && result.total > 0 && (
        <ul className="journalSearchResults">
          {result.candidates.map((candidate) => (
            <li key={candidate.id}>
              <button type="button" disabled={disabled} onClick={() => onPick(candidate)}>
                {studentLabel(candidate, t)}
              </button>
            </li>
          ))}
          {result.candidates.length < result.total && (
            <li>
              <button
                type="button"
                disabled={loading || disabled}
                onClick={() => void search(result.candidates.length)}
              >
                {t("journal.match.moreResults")}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function JournalStudentReview({
  student,
  hoursLabel,
  decision,
  teacherId,
  disabled,
  update,
  t,
  sourceLabels,
}: {
  student: JournalStudentMatch;
  sourceLabels?: Record<string, string>;
  hoursLabel: string;
  decision?: JournalStudentDecision;
  teacherId: number;
  disabled: boolean;
  update: (patch: Partial<Omit<JournalStudentDecision, "sourceRow">>) => void;
  t: TranslateFn;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [pickedCandidate, setPickedCandidate] = useState<JournalStudentCandidate | null>(null);
  const [exclusionOpen, setExclusionOpen] = useState(false);
  const [reason, setReason] = useState("");
  const excluded = decision?.excluded ?? student.excluded;
  const selected = decision?.studentId ?? student.studentId;
  const candidates =
    pickedCandidate && !student.candidates.some((candidate) => candidate.id === pickedCandidate.id)
      ? [...student.candidates, pickedCandidate]
      : student.candidates;
  const attention =
    !excluded &&
    (student.status !== "matched" ||
      student.enrollment.status !== "valid" ||
      student.warnings.length > 0);
  return (
    <div
      className={`journalStudentReview${attention ? " journalReviewAttention" : ""}${excluded ? " journalExcludedRow" : ""}`}
    >
      <div className="journalStudentSource">
        <strong>{student.rawName}</strong>
        <small>{t("journal.row", { row: student.sourceRow })}</small>
        <small>{hoursLabel}</small>
        <span className={attention ? "journalProvisional" : undefined}>
          {t(`journal.match.student.${student.status}`)}
        </span>
      </div>
      {excluded ? (
        <div className="journalExcludedReason">
          <span>
            {t("journal.match.exclusionReason")} ·{" "}
            {decision?.exclusionReason ?? student.exclusionReason}
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => update({ excluded: false, exclusionReason: "" })}
          >
            {t("journal.match.restore")}
          </button>
        </div>
      ) : (
        <div className="journalStudentControls">
          <label>
            <span>{t("journal.match.matchedStudent")}</span>
            <select
              aria-label={t("journal.match.studentSelect", { name: student.rawName })}
              value={selected === undefined ? "auto" : String(selected)}
              disabled={disabled}
              onChange={(event) =>
                update({
                  studentId: event.target.value === "auto" ? undefined : Number(event.target.value),
                })
              }
            >
              <option value="auto">{t("journal.match.automatic")}</option>
              <option value="0">{t("journal.match.clearStudent")}</option>
              {selected && !candidates.some((candidate) => candidate.id === selected) && (
                <option value={selected}>
                  #{selected} · {t("journal.match.unavailable")}
                </option>
              )}
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {studentLabel(candidate, t)}
                </option>
              ))}
            </select>
          </label>
          <div className="journalMatchActions">
            <button
              type="button"
              disabled={disabled}
              onClick={() => setSearchOpen((value) => !value)}
            >
              {t("journal.match.searchStudent")}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => setExclusionOpen((value) => !value)}
            >
              {t("journal.match.exclude")}
            </button>
          </div>
          {student.candidateCount > student.candidates.length && (
            <small>
              {t("journal.match.additionalCandidates", { count: student.candidateCount })}
            </small>
          )}
          {searchOpen && (
            <JournalStudentSearchControl
              teacherId={teacherId}
              t={t}
              disabled={disabled}
              onClose={() => setSearchOpen(false)}
              onPick={(candidate) => {
                setPickedCandidate(candidate);
                setSearchOpen(false);
                update({ studentId: candidate.id });
              }}
            />
          )}
          {exclusionOpen && (
            <div className="journalMatchActions">
              <input
                aria-label={t("journal.match.exclusionReason")}
                placeholder={t("journal.match.exclusionReason")}
                value={reason}
                maxLength={1000}
                onChange={(event) => setReason(event.target.value)}
              />
              <button
                type="button"
                disabled={disabled || !reason.trim()}
                onClick={() => {
                  update({ excluded: true, exclusionReason: reason.trim() });
                  setExclusionOpen(false);
                  setSearchOpen(false);
                  setReason("");
                }}
              >
                {t("journal.match.confirmExclusion")}
              </button>
              <button type="button" onClick={() => setExclusionOpen(false)}>
                {t("button.cancel")}
              </button>
            </div>
          )}
          <p className={student.enrollment.status === "valid" ? "formHint" : "journalProvisional"}>
            {t(`journal.match.enrollment.${student.enrollment.status}`)}
            {student.enrollment.billingMode && (
              <>
                {" "}
                ·{" "}
                {t(
                  student.enrollment.billingMode === "subscription"
                    ? "attendance.subscription"
                    : "attendance.hourly"
                )}
              </>
            )}
          </p>
        </div>
      )}
      <MatchingWarnings warnings={student.warnings} t={t} sourceLabels={sourceLabels} />
    </div>
  );
}

export function JournalBlockReview({
  block,
  matching,
  state,
  teacherId,
  change,
  formatHours,
  t,
}: {
  block: JournalBlock;
  matching: JournalBlockMatch;
  state: JournalMatchingState;
  teacherId: number;
  change: UpdateDecisions;
  formatHours: (hours: number) => string;
  t: TranslateFn;
}) {
  const decision = state.decisions.blocks.find((item) => sameJournalBlock(item, block));
  const courseId = decision?.courseId ?? matching.courseId;
  const sourceLabels = Object.fromEntries((state.result?.blocks ?? []).filter((item) => item.sourceLabel).map((item) => [item.sourceSheet, item.sourceLabel!]));
  return (
    <div className="journalBlockReview" aria-busy={state.loading}>
      <label className="journalCourseSelection">
        <span>{t("attendance.course")}</span>
        <select
          aria-label={t("journal.match.courseSelect", { row: block.sourceStartRow })}
          value={courseId === undefined ? "auto" : String(courseId)}
          disabled={state.loading || matching.excluded}
          onChange={(event) =>
            change((previous) =>
              chooseJournalCourse(
                previous,
                block,
                event.target.value === "auto" ? undefined : Number(event.target.value)
              )
            )
          }
        >
          <option value="auto">{t("journal.match.automatic")}</option>
          <option value="0">{t("journal.match.clearCourse")}</option>
          {courseId && !matching.candidates.some((course) => course.id === courseId) && (
            <option value={courseId}>
              #{courseId} · {t("journal.match.unavailable")}
            </option>
          )}
          {matching.candidates.map((course) => (
            <option key={course.id} value={course.id}>
              {course.name} · {t(`journal.type.${course.type}`)} ·{" "}
              {t("journal.match.enrollmentCoverage", { count: course.validEnrollments })}
              {!course.isActive ? ` · ${t("journal.match.inactive")}` : ""}
              {!course.belongsToTeacher ? ` · ${t("journal.match.warning.wrongTeacher")}` : ""}
            </option>
          ))}
        </select>
      </label>
      <p
        className={
          matching.courseStatus === "matched" || matching.excluded
            ? "formHint"
            : "journalProvisional"
        }
      >
        {t(`journal.match.course.${matching.courseStatus}`)}
      </p>
      <MatchingWarnings warnings={matching.warnings} t={t} sourceLabels={sourceLabels} />
      {matching.students.map((student) => {
        const source = block.students.find((row) => row.sourceRow === student.sourceRow);
        const incomplete = !source || journalRowHasIncompleteHours(block, source);
        const hoursLabel = `${t(incomplete ? "journal.match.knownHours" : "attendance.hours")} · ${source ? formatHours(source.totalHours) : "—"}`;
        return (
          <JournalStudentReview
            key={student.sourceRow}
            student={student}
              sourceLabels={sourceLabels}
            hoursLabel={hoursLabel}
            decision={decision?.students?.find((item) => item.sourceRow === student.sourceRow)}
            teacherId={teacherId}
            disabled={state.loading}
            update={(patch) =>
              change((previous) => updateJournalStudent(previous, block, student.sourceRow, patch))
            }
            t={t}
          />
        );
      })}
    </div>
  );
}

export function JournalMatchingSummary({
  state,
  t,
}: {
  state: JournalMatchingState;
  t: TranslateFn;
}) {
  const summary = state.result?.summary;
  if (!summary) return null;
  const items = [
    ["matchedStudents", summary.matchedStudents],
    ["studentsRequiringReview", summary.studentsRequiringReview],
    ["matchedBlocks", summary.matchedBlocks],
    ["blocksRequiringCourseSelection", summary.blocksRequiringCourseSelection],
    ["enrollmentIssues", summary.enrollmentIssues],
    ["parsingWarningsRequiringReview", summary.parsingWarningsRequiringReview],
    ["excludedStudents", summary.excludedStudents],
  ] as const;
  const ready = summary.ready && !state.loading && !state.error;
  return (
    <section className="journalMatchingSummary" aria-label={t("journal.match.summary")}>
      <h4>{t("journal.match.summary")}</h4>
      <p className={ready ? "journalReady" : "journalProvisional"} role="status">
        {t(
          state.loading
            ? "journal.match.rechecking"
            : ready
              ? "journal.match.ready"
              : "journal.match.notReady"
        )}
      </p>
      <dl className="journalStats">
        {items.map(([key, count]) => (
          <div key={key}>
            <dt>{t(`journal.match.summary.${key}`)}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
