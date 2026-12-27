import { useEffect, useState } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useConfirmDialog } from "../hooks/useConfirmDialog";
import { getTransport } from "../lib/api";
import { ApiRequestError, ConflictError } from "../lib/api/shared";
import type {
  MonthlyTeacherHours,
  TeacherHoursDecision,
  TeacherHoursIssue,
  TeacherHoursList,
  TeacherHoursLocation,
  TeacherHoursRequest,
  TeacherHoursReview,
  TeacherLesson,
} from "../lib/api/teacherHours";
import type { TranslateFn, UiLocale } from "../lib/i18n";

type Props = {
  year: number;
  month: number;
  t: TranslateFn;
  locale?: UiLocale;
  formatEUR: (amount: number) => string;
};
const formatHours = (value: number | null, locale: UiLocale) =>
  value == null ? "—" : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
const statusKey = (status: string) => `teacherHours.status.${status}`;
const initialRequest: TeacherHoursRequest = { sourceIds: null };

function errorMessage(error: unknown, t: TranslateFn) {
  const code =
    error instanceof ApiRequestError || error instanceof ConflictError ? error.code : undefined;
  return t(code ? `teacherHours.error.${code}` : "teacherHours.error.generic");
}

export function TeacherHoursScreen({ year, month, t, locale = "en-US", formatEUR }: Props) {
  const [list, setList] = useState<TeacherHoursList | null>(null);
  const [listError, setListError] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getTransport()
      .then((api) => api.listTeacherHours(year, month, controller.signal))
      .then((result) => {
        if (!controller.signal.aborted) {
          setList(result);
          setListError(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setListError(true);
      });
    return () => controller.abort();
  }, [year, month, revision]);
  const money = (value: number | null) => (value == null ? "—" : formatEUR(value / 100));
  const hours = (value: number | null) => formatHours(value, locale);
  const recalculate = () => setRevision((n) => n + 1);
  return (
    <section className="teacherHoursScreen">
      {listError && (
        <p role="alert">
          {t("teacherHours.error.generic")} <button onClick={recalculate}>{t("work.retry")}</button>
        </p>
      )}
      {!list && !listError && <p>{t("label.loading")}</p>}
      {list && (
        <>
          <div className="teacherHoursSummary">
            <div>
              <span>{t("teacherHours.confirmedTotal")}</span>
              <strong>{money(list.confirmedCents)}</strong>
            </div>
            <div>
              <span>{t("teacherHours.reviewableTotal")}</span>
              <strong>{money(list.reviewableCents)}</strong>
            </div>
          </div>
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  {[
                    "field.teacher",
                    "teacherHours.groupHours",
                    "teacherHours.individualHours",
                    "teacherHours.totalHours",
                    "teacherHours.rate",
                    "teacherHours.amount",
                    "field.status",
                  ].map((key) => (
                    <th key={key}>{t(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.teachers.map((teacher) => (
                  <tr
                    key={teacher.teacherId}
                    className={selected === teacher.teacherId ? "teacherHoursSelected" : undefined}
                  >
                    <td>
                      <button
                        className="linkButton"
                        onClick={() =>
                          setSelected(selected === teacher.teacherId ? null : teacher.teacherId)
                        }
                        aria-expanded={selected === teacher.teacherId}
                      >
                        {teacher.teacherName}
                      </button>
                    </td>
                    <td>{hours(teacher.groupHours)}</td>
                    <td>{hours(teacher.individualHours)}</td>
                    <td>{hours(teacher.totalHours)}</td>
                    <td>{money(teacher.rateCents)}</td>
                    <td>
                      <strong>{money(teacher.compensationCents)}</strong>
                    </td>
                    <td>
                      {t(statusKey(teacher.status))}{" "}
                      {teacher.sourceCount > 0 && (
                        <small className="mutedInline">
                          {t("teacherHours.sourceCount", { count: teacher.sourceCount })}
                        </small>
                      )}
                      {teacher.newSources && (
                        <span className="teacherHoursNotice">{t("teacherHours.newSources")}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.teachers.length === 0 && <p>{t("msg.noTeachers")}</p>}
          {selected != null && (
            <TeacherHoursDetail
              key={selected}
              id={selected}
              year={year}
              month={month}
              t={t}
              locale={locale}
              formatEUR={formatEUR}
              onChanged={recalculate}
              onClose={() => setSelected(null)}
            />
          )}
        </>
      )}
    </section>
  );
}

function TeacherHoursDetail({
  id,
  year,
  month,
  t,
  locale = "en-US",
  formatEUR,
  onChanged,
  onClose,
}: Props & { id: number; onChanged: () => void; onClose: () => void }) {
  const [review, setReview] = useState<TeacherHoursReview | null>(null);
  const [request, setRequest] = useState<TeacherHoursRequest>(initialRequest);
  const [rateInput, setRateInput] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const { confirmDialog, showConfirm, handleConfirmYes, handleConfirmNo } = useConfirmDialog();
  const money = (value: number | null) => (value == null ? "—" : formatEUR(value / 100));
  const hours = (value: number | null) => formatHours(value, locale);

  function accept(result: TeacherHoursReview) {
    setReview(result);
    setRequest(result.request);
    setRateInput((result.teacher.currentRateCents / 100).toFixed(2));
    setDirty(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    getTransport()
      .then((api) => api.reviewTeacherHours(id, year, month, initialRequest, controller.signal))
      .then((result) => {
        if (!controller.signal.aborted) accept(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure, t));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [id, year, month, t]);

  const edit = (next: TeacherHoursRequest) => {
    setRequest(next);
    setDirty(true);
    setError("");
  };
  async function refresh(next: TeacherHoursRequest) {
    const api = await getTransport();
    accept(await api.reviewTeacherHours(id, year, month, next));
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(failure, t));
    } finally {
      setBusy(false);
    }
  }
  if (!review)
    return (
      <div className="teacherHoursDetail">
        {busy ? (
          <p>{t("label.loading")}</p>
        ) : (
          <p role="alert">
            {error}{" "}
            <button onClick={() => void run(() => refresh(initialRequest))}>
              {t("work.retry")}
            </button>
          </p>
        )}
        <button onClick={onClose}>{t("button.close")}</button>
      </div>
    );
  const teacher: MonthlyTeacherHours = review.teacher;
  const confirmed = teacher.status === "confirmed";
  const chosen = request.sourceIds ?? [];
  const decisions = request.decisions ?? [];
  const lessonExclusions = request.lessonExclusions ?? [];
  const acknowledged = request.acknowledgedOverlaps ?? [];
  const rateText = rateInput.trim().replace(",", ".");
  const rate = /^\d+(\.\d{1,2})?$/.test(rateText) ? Math.round(Number(rateText) * 100) : NaN;
  const validRate = Number.isSafeInteger(rate) && rate >= 0;
  const invalidReasons =
    decisions.some((item) => !item.reason.trim()) ||
    lessonExclusions.some((item) => !item.reason.trim());
  const sourceNames = new Map(review.sources.map((source) => [source.importId, source.filename]));
  const lessons = new Map(review.lessons.map((lesson) => [lesson.id, lesson]));
  function location(item: TeacherHoursLocation) {
    return [
      sourceNames.get(item.importId),
      item.sourceLabel || item.sourceSheet,
      item.block && t("journal.block", { number: item.block }),
      item.row && t("journal.row", { row: item.row }),
      item.column && t("journal.final.column", { column: item.column }),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function label(lesson: TeacherLesson | undefined) {
    return lesson
      ? [lesson.date, lesson.courseName, location(lesson)].filter(Boolean).join(" · ")
      : "—";
  }
  function setDecision(issue: TeacherHoursIssue, next?: TeacherHoursDecision) {
    edit({
      ...request,
      decisions: [...decisions.filter((d) => d.id !== issue.id), ...(next ? [next] : [])],
      acknowledgedOverlaps: [],
    });
  }
  function setLessonExclusion(id: string, reason: string | null) {
    edit({
      ...request,
      lessonExclusions: [
        ...lessonExclusions.filter((d) => d.id !== id),
        ...(reason == null ? [] : [{ id, reason }]),
      ],
      acknowledgedOverlaps: [],
    });
  }
  function chooseSource(sourceId: string, checked: boolean) {
    edit({
      ...request,
      sourceIds: checked ? [...chosen, sourceId] : chosen.filter((value) => value !== sourceId),
      decisions: [],
      lessonExclusions: [],
      acknowledgedOverlaps: [],
    });
  }
  function confirmMonth() {
    showConfirm(
      t("teacherHours.confirmPrompt"),
      () =>
        run(async () => {
          const api = await getTransport();
          await api.confirmTeacherHours(id, year, month, review!.request, review!.snapshotToken!);
          await refresh(initialRequest);
          onChanged();
        }),
      t("teacherHours.confirm"),
      "primary"
    );
  }
  function reopenMonth() {
    showConfirm(
      t("teacherHours.reopenPrompt"),
      () =>
        run(async () => {
          const api = await getTransport();
          await api.reopenTeacherHours(id, year, month, teacher.version);
          await refresh(initialRequest);
          onChanged();
        }),
      t("teacherHours.reopen"),
      "primary"
    );
  }

  return (
    <div className="teacherHoursDetail" aria-busy={busy}>
      <div className="teacherHoursHeading">
        <div>
          <h2>{teacher.teacherName}</h2>
          <span>{t(statusKey(teacher.status))}</span>
          {teacher.confirmedAt && (
            <small className="mutedInline">{teacher.confirmedAt.slice(0, 10)}</small>
          )}
        </div>
        <button disabled={busy} onClick={onClose}>
          {t("button.close")}
        </button>
      </div>
      {teacher.newSources && <p className="teacherHoursNotice">{t("teacherHours.newSources")}</p>}
      <div className="teacherHoursSummary">
        {[
          ["teacherHours.groupHours", hours(review.groupHours)],
          ["teacherHours.individualHours", hours(review.individualHours)],
          ["teacherHours.totalHours", hours(review.totalHours)],
          ["teacherHours.rate", money(review.rateCents)],
          ["teacherHours.amount", money(review.compensationCents)],
        ].map(([key, value]) => (
          <div key={key}>
            <span>{t(key)}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {dirty && <p className="teacherHoursNotice">{t("teacherHours.dirty")}</p>}
      {error && (
        <p role="alert" className="teacherHoursNotice">
          {error}
        </p>
      )}
      <fieldset disabled={busy} className="teacherHoursRate">
        <legend>{t("teacherHours.currentRate")}</legend>
        <label>
          {t("teacherHours.rateEuro")}{" "}
          <input
            type="text"
            inputMode="decimal"
            value={rateInput}
            onChange={(event) => setRateInput(event.target.value)}
          />
        </label>
        <button
          disabled={dirty || !validRate || rate === teacher.currentRateCents}
          onClick={() =>
            void run(async () => {
              const api = await getTransport();
              await api.updateTeacherRate(id, rate, teacher.currentRateCents);
              await refresh(request);
              onChanged();
            })
          }
        >
          {t("button.save")}
        </button>
        {teacher.savedRateCents != null && (
          <span>
            {t("teacherHours.savedRate")} {money(teacher.savedRateCents)}
          </span>
        )}
        {!confirmed && teacher.savedRateCents != null && (
          <label>
            <input
              type="checkbox"
              checked={!!request.useCurrentRate}
              onChange={(event) => edit({ ...request, useCurrentRate: event.target.checked })}
            />{" "}
            {t("teacherHours.useCurrentRate")}
          </label>
        )}
      </fieldset>
      <fieldset disabled={busy || confirmed} className="teacherHoursSources">
        <legend>{t("teacherHours.sources")}</legend>
        {review.sources.length === 0 && <p>{t(statusKey("no_journal"))}</p>}
        {review.sources.length > 1 && <p>{t("teacherHours.selectSources")}</p>}
        {review.sources.map((source) => (
          <label key={source.importId} className="teacherHoursSource">
            <input
              type="checkbox"
              checked={chosen.includes(source.importId)}
              disabled={source.status === "unavailable"}
              onChange={(event) => chooseSource(source.importId, event.target.checked)}
            />
            <span>
              <strong>{source.filename}</strong> · {t(`teacherHours.source.${source.sourceType}`)} ·{" "}
              {source.appliedAt && new Date(source.appliedAt).toLocaleString(locale)} ·{" "}
              {t(statusKey(source.status))}
              <small>
                {t("teacherHours.sourceHours", {
                  group: hours(source.groupHours),
                  individual: hours(source.individualHours),
                  total: hours(source.totalHours),
                })}{" "}
                · {source.fingerprint.slice(0, 12)} · {source.importId.slice(0, 8)}
              </small>
              {source.unavailableReason && (
                <small>{t(`teacherHours.unavailable.${source.unavailableReason}`)}</small>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      {review.issues.length > 0 && (
        <fieldset disabled={busy || confirmed}>
          <legend>{t("teacherHours.evidence")}</legend>
          {review.issues.map((issue) => {
            const decision = decisions.find((d) => d.id === issue.id);
            const warning = issue.code.startsWith("sourceWarning:")
              ? issue.code.slice("sourceWarning:".length)
              : null;
            return (
              <div className="teacherHoursIssue" key={issue.id}>
                <strong>
                  {warning
                    ? t(`journal.warning.${warning}`)
                    : t(`teacherHours.issue.${issue.code}`)}
                </strong>
                <small>
                  {location(issue)} {issue.studentName && `· ${issue.studentName}`}
                </small>
                {issue.originalReason && (
                  <span>
                    {t("teacherHours.originalReason")} {issue.originalReason}
                  </span>
                )}
                {issue.invoiceStatus && (
                  <span>
                    {t("teacherHours.invoiceStatus")} {t(`status.${issue.invoiceStatus}`)}
                  </span>
                )}
                {!!issue.values?.length && (
                  <small>
                    {issue.values
                      .map(
                        (value) =>
                          `${value.date || t("journal.final.column", { column: value.column })}: ${value.hours == null ? value.rawValue || "—" : hours(value.hours)}`
                      )
                      .join(" · ")}
                  </small>
                )}
                <div className="teacherHoursDecision">
                  <label>
                    {t("teacherHours.decision")}{" "}
                    <select
                      value={decision?.action || ""}
                      onChange={(event) =>
                        setDecision(
                          issue,
                          event.target.value
                            ? {
                                id: issue.id,
                                action: event.target.value as TeacherHoursDecision["action"],
                                reason: decision?.reason || "",
                              }
                            : undefined
                        )
                      }
                    >
                      <option value="">{t("teacherHours.unresolved")}</option>
                      {issue.canInclude && (
                        <option value="include">{t("teacherHours.include")}</option>
                      )}
                      <option value="exclude">{t("teacherHours.exclude")}</option>
                    </select>
                  </label>
                  {decision && (
                    <label>
                      {t("teacherHours.reason")}{" "}
                      <input
                        value={decision.reason}
                        maxLength={1000}
                        onChange={(event) =>
                          setDecision(issue, { ...decision, reason: event.target.value })
                        }
                      />
                    </label>
                  )}
                </div>
              </div>
            );
          })}
        </fieldset>
      )}
      {review.overlaps.length > 0 && (
        <fieldset disabled={busy || confirmed}>
          <legend>{t("teacherHours.overlaps")}</legend>
          {review.overlaps.map((overlap) => (
            <div className="teacherHoursIssue" key={overlap.id}>
              <strong>
                {t(overlap.exact ? "teacherHours.exactOverlap" : "teacherHours.potentialOverlap")}
              </strong>
              <small>{label(lessons.get(overlap.firstLessonId))}</small>
              <small>{label(lessons.get(overlap.secondLessonId))}</small>
              {!overlap.exact && (
                <label>
                  <input
                    type="checkbox"
                    checked={acknowledged.includes(overlap.id)}
                    onChange={(event) =>
                      edit({
                        ...request,
                        acknowledgedOverlaps: event.target.checked
                          ? [...acknowledged, overlap.id]
                          : acknowledged.filter((value) => value !== overlap.id),
                      })
                    }
                  />{" "}
                  {t("teacherHours.separateLessons")}
                </label>
              )}
            </div>
          ))}
        </fieldset>
      )}
      {review.courseTotals.length > 0 && (
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>{t("field.course")}</th>
                <th>{t("teacherHours.lessonType")}</th>
                <th>{t("teacherHours.totalHours")}</th>
              </tr>
            </thead>
            <tbody>
              {review.courseTotals.map((course) => (
                <tr key={`${course.courseId}-${course.courseName}-${course.type}`}>
                  <td>{course.courseName || t("teacherHours.unassigned")}</td>
                  <td>{t(`journal.type.${course.type}`)}</td>
                  <td>{hours(course.hours)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {review.lessons.length > 0 && (
        <details className="teacherHoursLessons" open={review.overlaps.length > 0 || undefined}>
          <summary>{t("teacherHours.lessonDetails", { count: review.lessons.length })}</summary>
          {review.lessons.map((lesson) => {
            const exclusion = lessonExclusions.find((value) => value.id === lesson.id);
            return (
              <div className="teacherHoursIssue" key={lesson.id}>
                <strong>{label(lesson)}</strong>
                <span>
                  {t(`journal.type.${lesson.type}`)} · {hours(lesson.hours)}{" "}
                  {lesson.excluded && `· ${t("teacherHours.exclude")}`}{" "}
                  {!lesson.complete && `· ${t("teacherHours.unresolved")}`}
                </span>
                <small>
                  {lesson.rows
                    .map(
                      (row) =>
                        `${row.name}: ${hours(row.hours)}${row.included ? "" : ` (${t("teacherHours.exclude")})`}`
                    )
                    .join(" · ")}
                </small>
                {!confirmed && !lesson.excluded && (
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={!!exclusion}
                      onChange={(event) =>
                        setLessonExclusion(lesson.id, event.target.checked ? "" : null)
                      }
                    />{" "}
                    {t("teacherHours.excludeLesson")}
                  </label>
                )}
                {!confirmed && lesson.excluded && exclusion && (
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked
                      onChange={() => setLessonExclusion(lesson.id, null)}
                    />{" "}
                    {t("teacherHours.excludeLesson")}
                  </label>
                )}
                {exclusion && (
                  <label>
                    {t("teacherHours.reason")}{" "}
                    <input
                      disabled={busy || confirmed}
                      value={exclusion.reason}
                      maxLength={1000}
                      onChange={(event) => setLessonExclusion(lesson.id, event.target.value)}
                    />
                  </label>
                )}
              </div>
            );
          })}
        </details>
      )}
      <div className="teacherHoursActions">
        {confirmed ? (
          <button disabled={busy} onClick={reopenMonth}>
            {t("teacherHours.reopen")}
          </button>
        ) : (
          <>
            <button
              disabled={busy || invalidReasons}
              onClick={() => void run(() => refresh(request))}
            >
              {t("teacherHours.review")}
            </button>
            <button
              className="btnPrimary"
              disabled={busy || dirty || !review.ready || !review.snapshotToken}
              onClick={confirmMonth}
            >
              {t("teacherHours.confirm")}
            </button>
          </>
        )}
      </div>
      {confirmDialog && (
        <ConfirmDialog
          dialog={confirmDialog}
          onConfirm={handleConfirmYes}
          onCancel={handleConfirmNo}
          t={t}
        />
      )}
    </div>
  );
}
