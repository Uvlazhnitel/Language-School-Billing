import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import type {
  JournalParsingReview,
  JournalPreview,
  PhotoSession,
  JournalApplyResult,
  JournalWarning,
  TeacherDTO,
} from "../../lib/api";
import { useJournalMatching } from "../../hooks/useJournalMatching";
import {
  acknowledgeJournalWarning,
  emptyJournalDecisions,
  journalBlockKey,
  journalRowHasIncompleteHours,
} from "../../lib/journalReview";
import { canReviewJournal, expectedJournalMatches } from "../../lib/journalApply";
import { JournalFinalReview, type JournalFinalInput } from "./JournalFinalReview";
import { JournalBlockReview, JournalMatchingSummary } from "./JournalMatchingReview";
import { ApiRequestError, AuthRequiredError, AuthorizationError, ConflictError } from "../../lib/api/shared";
import { previewJournalImport } from "../../lib/attendance";
import { cancelJournalPhotos, photoExclusions, photoFilesError, recognizeJournalPhotos, rematchJournalPhotos } from "../../lib/journalVision";
import { JournalPhotoPicker, JournalPhotoReview } from "./JournalPhotoReview";
import { getMonthNames, type TranslateFn, type UiLocale } from "../../lib/i18n";
import { listTeachers } from "../../lib/teachers";
import { AsyncButtonLabel } from "../AsyncButtonLabel";
import { ConfirmDialog } from "../ConfirmDialog";
import { useConfirmDialog } from "../../hooks/useConfirmDialog";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

type Props = {
  year: number;
  month: number;
  canPhotoImport?: boolean;
  locale: UiLocale;
  t: TranslateFn;
  onClose: (result?: JournalApplyResult) => void;
  onApplied?: (result: JournalApplyResult) => void;
  onViewInvoices?: (result: JournalApplyResult) => void;
};

function fileError(file: File | null) {
  if (!file) return "";
  if (!/\.xlsx$/i.test(file.name)) return "invalidFileType";
  if (file.size === 0) return "invalidUpload";
  if (file.size > MAX_FILE_BYTES) return "limitExceeded";
  return "";
}

function requestError(error: unknown) {
  if (error instanceof ApiRequestError || error instanceof ConflictError) return error.code ?? "requestFailed";
  if (error instanceof AuthRequiredError || error instanceof AuthorizationError)
    return "permission";
  return "requestFailed";
}

function errorMessage(code: string, t: TranslateFn) {
  const key = `journal.error.${code}`;
  const message = t(key);
  return message === key ? t("journal.error.requestFailed") : message;
}

function columnName(column: number) {
  let result = "";
  for (let index = column; index > 0; index = Math.floor((index - 1) / 26)) {
    result = String.fromCharCode(65 + ((index - 1) % 26)) + result;
  }
  return result;
}

function warningLocation(warning: JournalWarning, t: TranslateFn) {
  if (warning.sourceRow && warning.sourceColumn) {
    return `${warning.sourceSheet} · ${columnName(warning.sourceColumn)}${warning.sourceRow}`;
  }
  if (warning.sourceRow) {
    return `${warning.sourceSheet} · ${t("journal.row", { row: warning.sourceRow })}`;
  }
  return warning.sourceSheet;
}

function JournalWarnings({
  warnings,
  reviews,
  matching,
  t,
}: {
  warnings: JournalWarning[];
  reviews?: JournalParsingReview[];
  matching?: ReturnType<typeof useJournalMatching>;
  t: TranslateFn;
}) {
  if (!warnings.length) return null;
  return (
    <div className="journalWarnings">
      <strong>{t("journal.warnings", { count: warnings.length })}</strong>
      <ul>
        {warnings.map((warning, index) => {
          const review = reviews?.[index];
          return (
            <li key={`${warning.sourceRow}-${warning.sourceColumn}-${warning.code}-${index}`}>
              <span className="journalWarningLocation">{warningLocation(warning, t)}</span>
              {" · "}
              {t(`journal.warning.${warning.code}`)}
              {warning.rawValue !== undefined && (
                <>
                  {" "}
                  · <code>{warning.rawValue}</code>
                </>
              )}
              {review && matching && (
                <div className="journalWarningReview">
                  <span>
                    {t(
                      review.resolved
                        ? "journal.match.warningReviewed"
                        : review.blocking
                          ? "journal.match.warningBlocking"
                          : "journal.match.warningAdvisory"
                    )}
                  </span>
                  {review.canAcknowledge && (!review.resolved || review.acknowledged) && (
                    <button
                      type="button"
                      disabled={matching.loading}
                      onClick={() =>
                        matching.change((previous) =>
                          acknowledgeJournalWarning(previous, review.id, !review.acknowledged)
                        )
                      }
                    >
                      {t(
                        review.acknowledged
                          ? "journal.match.undoAcknowledgement"
                          : "journal.match.acknowledge"
                      )}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function JournalPreviewContent({
  preview,
  locale,
  t,
  matching,
}: {
  preview: JournalPreview;
  matching?: ReturnType<typeof useJournalMatching>;
  locale: UiLocale;
  t: TranslateFn;
}) {
  const formatHours = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format;
  const formatDate = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const { summary } = preview;
  const matchingBlocks = new Map(
    matching?.result?.blocks.map((block) => [journalBlockKey(block), block])
  );
  const stats = [
    [t("journal.blocks"), summary.blockCount],
    [t("journal.groupBlocks"), summary.groupBlocks],
    [t("journal.individualBlocks"), summary.individualBlocks],
    [t("journal.studentRows"), summary.studentRows],
    [t("journal.studentHours"), formatHours(summary.studentHours)],
    [t("journal.provisionalTeacherHours"), formatHours(summary.teacherHours)],
  ] as const;
  return (
    <div className="journalPreview" aria-label={t("journal.preview")}>
      <h4>
        {t("journal.preview")} · {preview.sourceFilename}
      </h4>
      <dl className="journalStats">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {summary.provisional && (
        <p className="journalProvisional" role="status">
          {t("journal.provisionalNotice")}
        </p>
      )}
      {matching && <JournalMatchingSummary state={matching} t={t} />}
      {!!matching?.error && (
        <p role="alert" className="formHint formHintError">
          {errorMessage(requestError(matching.error), t)}{" "}
          <button type="button" disabled={matching.loading} onClick={matching.retry}>
            {t("work.retry")}
          </button>
        </p>
      )}
      <JournalWarnings
        warnings={preview.warnings}
        reviews={matching?.result?.parsingWarnings}
        matching={matching}
        t={t}
      />
      {preview.blocks.length === 0 && <p>{t("journal.empty")}</p>}
      {preview.blocks.map((block, index) => {
        const reviewedBlock = matchingBlocks.get(journalBlockKey(block));
        const warnings = [
          ...block.warnings,
          ...block.students.flatMap((student) => student.warnings),
        ];
        return (
          <details
            className="journalBlock"
            key={`${block.sourceSheet}-${block.sourceStartRow}`}
            open={index === 0 || block.provisional}
          >
            <summary>
              <span>
                <strong>
                  {t("journal.block", { number: index + 1 })} ·{" "}
                  {t(`journal.type.${block.lessonType}`)}
                </strong>
                <small>
                  {block.sourceLabel ?? block.sourceSheet} · {t("journal.row", { row: block.sourceStartRow })}
                </small>
                {reviewedBlock && (
                  <small
                    className={
                      reviewedBlock.ready && !matching?.loading && !matching?.error
                        ? "journalReady"
                        : "journalProvisional"
                    }
                  >
                    {t(
                      reviewedBlock.excluded
                        ? "journal.match.course.excluded"
                        : reviewedBlock.ready && !matching?.loading && !matching?.error
                          ? "journal.match.blockReady"
                          : "journal.match.blockNeedsReview"
                    )}
                  </small>
                )}
              </span>
              <span>
                {t("journal.teacherHours")} · <strong>{formatHours(block.teacherHours)}</strong>
                {block.provisional && (
                  <small className="journalProvisional">{t("journal.provisional")}</small>
                )}
                {warnings.length > 0 && (
                  <small>{t("journal.warnings", { count: warnings.length })}</small>
                )}
              </span>
            </summary>
            {matching && reviewedBlock && (
              <JournalBlockReview
                block={block}
                matching={reviewedBlock}
                state={matching}
                teacherId={preview.teacherId}
                change={matching.change}
                formatHours={formatHours}
                t={t}
              />
            )}
            {block.students.length > 0 && (
              <div className="tableWrap journalTableWrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t("attendance.student")}</th>
                      {block.lessonColumns.map((lesson) => (
                        <th key={lesson.sourceColumn} scope="col" title={lesson.date}>
                          <time dateTime={lesson.date}>
                            {formatDate.format(new Date(`${lesson.date}T00:00:00Z`))}
                          </time>
                          <small>{preview.sourceType === "photo" ? t("journal.final.column", { column: lesson.sourceColumn }) : columnName(lesson.sourceColumn)}</small>
                        </th>
                      ))}
                      <th scope="col">{t("attendance.total")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {block.students.map((student) => (
                      <tr key={student.sourceRow}>
                        <th scope="row">
                          {student.rawName}
                          <small>{t("journal.row", { row: student.sourceRow })}</small>
                          {reviewedBlock?.students.find(
                            (row) => row.sourceRow === student.sourceRow
                          )?.excluded && <small>{t("journal.match.student.excluded")}</small>}
                        </th>
                        {block.lessonColumns.map((lesson) => {
                          const hours = student.attendanceEntries.find(
                            (entry) => entry.sourceColumn === lesson.sourceColumn
                          )?.hours;
                          return (
                            <td
                              key={lesson.sourceColumn}
                              className={hours == null ? "journalInvalidCell" : undefined}
                            >
                              {hours == null ? (
                                <abbr title={t("journal.invalidCell")}>—</abbr>
                              ) : (
                                formatHours(hours)
                              )}
                            </td>
                          );
                        })}
                        <td>
                          <strong>{formatHours(student.totalHours)}</strong>
                          {journalRowHasIncompleteHours(block, student) && (
                            <small className="journalProvisional">
                              {t("journal.match.knownHours")}
                            </small>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <JournalWarnings
              warnings={warnings}
              reviews={reviewedBlock?.parsingWarnings}
              matching={matching}
              t={t}
            />
          </details>
        );
      })}
    </div>
  );
}

export function JournalImportModal({ year, month, canPhotoImport = false, locale, t, onClose, onApplied, onViewInvoices }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [teachers, setTeachers] = useState<TeacherDTO[]>([]);
  const [teacherLoading, setTeacherLoading] = useState(true);
  const [teacherLoadError, setTeacherLoadError] = useState(false);
  const [teacherRetry, setTeacherRetry] = useState(0);
  const [teacherId, setTeacherId] = useState("");
  const [selectedYear, setSelectedYear] = useState(String(year));
  const [selectedMonth, setSelectedMonth] = useState(month);
  const [file, setFile] = useState<File | null>(null);
  const [sourceKind, setSourceKind] = useState<"excel" | "photo">("excel");
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoSession, setPhotoSession] = useState<PhotoSession | null>(null);
  const photoSessionRef = useRef<PhotoSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<JournalPreview | null>(null);
  const matching = useJournalMatching();
  const [fingerprint, setFingerprint] = useState("");
  const [finalInput, setFinalInput] = useState<JournalFinalInput | null>(null);
  const [finalVisible, setFinalVisible] = useState(false);
  const [finalBusy, setFinalBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const { confirmDialog, showConfirm, handleConfirmYes, handleConfirmNo } = useConfirmDialog();
  const [appliedResult, setAppliedResult] = useState<JournalApplyResult | null>(null);
  const hasReview = !!preview || !!photoSession || !!finalInput;
  const busy = loading || finalBusy || photoBusy || matching.loading;
  function discardReview(action: () => void) {
    if (busy || activeRequest.current) return;
    if (hasReview && !appliedResult) showConfirm(t("journal.discardReview"), action, t("journal.discard"), "danger");
    else action();
  }
  function close() {
    // Parsing/recognition requests can be cancelled by closing the dialog.
    // Only an actual attendance write needs to finish before closing.
    if (applying) return;
    const action = () => onClose(appliedResult ?? undefined);
    if ((hasReview || busy || activeRequest.current) && !appliedResult) {
      showConfirm(t("journal.discardReview"), action, t("journal.discard"), "danger");
    } else action();
  }

  useEffect(() => {
    if (appliedResult || (!hasReview && !loading)) return;
    const preventExit = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", preventExit);
    return () => window.removeEventListener("beforeunload", preventExit);
  }, [hasReview, loading, appliedResult]);

  useEffect(() => {
    let active = true;
    setTeacherLoading(true);
    setTeacherLoadError(false);
    void listTeachers("")
      .then((items) => {
        if (active) setTeachers(items.filter((teacher) => teacher.isActive));
      })
      .catch(() => {
        if (active) setTeacherLoadError(true);
      })
      .finally(() => {
        if (active) setTeacherLoading(false);
      });
    return () => {
      active = false;
    };
  }, [teacherRetry]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => {
      activeRequest.current?.abort();
      if (photoSessionRef.current) void cancelJournalPhotos(photoSessionRef.current.id).catch(() => undefined);
      previousFocus?.focus();
    };
  }, []);

  const validYear = /^\d{1,4}$/.test(selectedYear) && Number(selectedYear) >= 1;
  const selectedFileError = sourceKind === "excel" ? fileError(file) : photoFilesError(photos);
  const canPreview =
    !busy &&
    !hasReview &&
    !teacherLoading &&
    !teacherLoadError &&
    !!teacherId &&
    validYear &&
    (sourceKind === "excel" ? !!file : canPhotoImport && photos.length > 0 && !photoSession) &&
    !selectedFileError;

  function clearPreview() {
    setPreview(null);
    setFingerprint("");
    setFinalInput(null);
    setFinalVisible(false);
    matching.reset();
    setError("");
  }

  function acceptPhoto(session: PhotoSession) {
    photoSessionRef.current = session;
    setPhotoSession(session);
  }

  function resetPhoto() {
    const current = photoSessionRef.current;
    photoSessionRef.current = null;
    setPhotoSession(null);
    if (current) void cancelJournalPhotos(current.id).catch(() => undefined);
    clearPreview();
  }

  async function continuePhoto() {
    if (!photoSession?.ready || !photoSession.preview || busy || activeRequest.current) return;
    const session = photoSession;
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      const result = await rematchJournalPhotos(session.id, session.revision, emptyJournalDecisions(), controller.signal);
      if (!controller.signal.aborted && session.preview) {
        setPreview(session.preview);
        setFingerprint(session.sourceFingerprint);
        matching.start(session.preview, result, { id: session.id, revision: session.revision });
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(requestError(reason));
    } finally {
      if (!controller.signal.aborted) { setLoading(false); activeRequest.current = null; }
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canPreview || activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    clearPreview();
    setLoading(true);
    try {
      if (sourceKind === "photo") {
        const session = await recognizeJournalPhotos(photos, Number(teacherId), Number(selectedYear), selectedMonth, controller.signal);
        if (!controller.signal.aborted) acceptPhoto(session);
        return;
      }
      if (!file) return;
      const result = await previewJournalImport(
        file,
        Number(teacherId),
        Number(selectedYear),
        selectedMonth,
        controller.signal
      );
      if (!controller.signal.aborted) {
        const { matching: initialMatching, sourceFingerprint, ...parsed } = result;
        setFingerprint(sourceFingerprint);
        setPreview(parsed);
        matching.start(parsed, initialMatching);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(requestError(reason));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        activeRequest.current = null;
      }
    }
  }

  function openFinalReview() {
    if (!preview || !matching.result || !canReviewJournal(matching.result)) return;
    const upload = sourceKind === "photo" && photoSession?.ready
      ? { kind: "photo" as const, id: photoSession.id, revision: photoSession.revision }
      : file ? { kind: "excel" as const, file } : null;
    if (!upload) return;
    const request = { sourceFingerprint: fingerprint, decisions: matching.decisions, expectedMatches: expectedJournalMatches(matching.result) };
    // Returning from final review keeps its form in memory when the same
    // source and matching decisions are still valid. A changed mapping needs a new review.
    if (finalInput?.source === preview && JSON.stringify(finalInput.request) === JSON.stringify(request)) {
      setFinalVisible(true);
      return;
    }
    setFinalInput({
      source: preview, upload,
      request,
      exclusions: [
        ...(sourceKind === "photo" && photoSession ? photoExclusions(photoSession) : []),
        ...matching.result.blocks.flatMap((block) => block.students.filter((student) => student.excluded).map((student) => ({
          name: student.rawName,
          source: `${preview.blocks.find((source) => journalBlockKey(source) === journalBlockKey(block))?.sourceLabel ?? block.sourceSheet} · ${student.sourceRow}`,
          reason: student.exclusionReason ?? "",
        }))),
      ],
    });
    setFinalVisible(true);
  }

  return (
    <>
    <div className="modal" onClick={close}>
      <div
        className={`modalBody modalBodyWide journalImportModal ${sourceKind === "photo" && photoSession ? "journalImportModalPhoto" : ""}`}
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          } else if (event.key === "Tab") {
            const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, textarea:not(:disabled)"
            )).filter(element => element.getClientRects().length > 0);
            const first = stops[0];
            const last = stops[stops.length - 1];
            if (
              event.shiftKey &&
              (document.activeElement === first || document.activeElement === event.currentTarget)
            ) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <h3 id={titleId}>{t("journal.import")}</h3>
        {finalInput && (
          <div hidden={!finalVisible}>
            <JournalFinalReview input={finalInput} locale={locale} t={t}
              onBack={() => setFinalVisible(false)} onClose={close} onBusy={setFinalBusy} onApplying={setApplying} onDiscard={discardReview}
              onApplied={(result) => { setAppliedResult(result); onApplied?.(result); }}
              onViewInvoices={(result) => { if (onViewInvoices) onViewInvoices(result); else onClose(); }} />
          </div>
        )}
        {!finalVisible && <>
        <p className="formHint">{t(sourceKind === "photo" ? "journal.photo.hint" : "journal.readOnly")}</p>
        <form onSubmit={(event) => void submit(event)}>
          <div className="formRow">
            <label htmlFor={`${titleId}-source`}>{t("journal.photo.source")}</label>
            <select id={`${titleId}-source`} value={sourceKind} disabled={busy || hasReview} onChange={(event) => {
              resetPhoto(); setFile(null); setPhotos([]); setSourceKind(event.target.value as "excel" | "photo");
            }}>
              <option value="excel">{t("journal.photo.excel")}</option>
              <option value="photo" disabled={!canPhotoImport}>{t("journal.photo.photos")}</option>
            </select>
          </div>
          {!canPhotoImport && <p className="formHint">{t("journal.error.photoDisabled")}</p>}
          <div className="formRow">
            <label htmlFor={`${titleId}-teacher`}>{t("attendance.teacher")}</label>
            <select
              id={`${titleId}-teacher`}
              value={teacherId}
              disabled={busy || hasReview || teacherLoading || teacherLoadError}
              onChange={(event) => {
                setTeacherId(event.target.value);
                clearPreview();
              }}
              required
            >
              <option value="">
                {teacherLoading ? t("label.loading") : t("journal.selectTeacher")}
              </option>
              {teachers.map((teacher) => (
                <option key={teacher.id} value={teacher.id}>
                  {teacher.fullName}
                </option>
              ))}
            </select>
          </div>
          {teacherLoadError && (
            <p role="alert" className="formHint formHintError">
              {t("journal.error.teachers")}{" "}
              <button type="button" onClick={() => setTeacherRetry((value) => value + 1)}>
                {t("work.retry")}
              </button>
            </p>
          )}
          {!teacherLoading && !teacherLoadError && teachers.length === 0 && (
            <p className="formHint">{t("journal.noTeachers")}</p>
          )}
          <div className="formRow">
            <label htmlFor={`${titleId}-month`}>{t("field.month")}</label>
            <select
              id={`${titleId}-month`}
              value={selectedMonth}
              disabled={busy || hasReview}
              onChange={(event) => {
                setSelectedMonth(Number(event.target.value));
                clearPreview();
              }}
            >
              {getMonthNames(locale).map((name, index) => (
                <option key={index} value={index + 1}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="formRow">
            <label htmlFor={`${titleId}-year`}>{t("field.year")}</label>
            <input
              id={`${titleId}-year`}
              type="number"
              min={1}
              max={9999}
              step={1}
              required
              value={selectedYear}
              disabled={busy || hasReview}
              onChange={(event) => {
                setSelectedYear(event.target.value);
                clearPreview();
              }}
            />
          </div>
          {!validYear && (
            <p className="formHint formHintError" role="alert">
              {t("journal.error.invalidPeriod")}
            </p>
          )}
          {sourceKind === "photo" ? (
            !photoSession && <JournalPhotoPicker files={photos} onChange={(next) => { setPhotos(next); clearPreview(); }} disabled={busy} t={t} />
          ) : <div className="formRow">
            <label htmlFor={`${titleId}-file`}>{t("journal.file")}</label>
            <input
              id={`${titleId}-file`}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              ref={fileInput}
              required
              disabled={busy || hasReview}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                clearPreview();
              }}
            />
          </div>
          }
          {sourceKind === "excel" && hasReview && file && <p className="formHint">{file.name}</p>}
          {selectedFileError && (
            <p className="formHint formHintError" role="alert">
              {errorMessage(selectedFileError, t)}
            </p>
          )}
          {error && (
            <p className="formHint formHintError" role="alert">
              {errorMessage(error, t)}
            </p>
          )}
          <div className="journalFormActions">
            {hasReview ? (
              <button type="button" disabled={busy} onClick={() => discardReview(() => {
                resetPhoto();
                if (sourceKind === "excel") {setFile(null); if (fileInput.current) fileInput.current.value = "";}
              })}>{t(sourceKind === "photo" ? "journal.photo.changePhotos" : "journal.changeJournal")}</button>
            ) : <button type="submit" className="btnPrimary" disabled={!canPreview} aria-busy={loading}>
              <AsyncButtonLabel busy={loading} label={t(sourceKind === "photo" ? "journal.photo.recognize" : "journal.preview")}
                busyLabel={t(sourceKind === "photo" ? "journal.photo.recognizing" : "label.loading")} />
            </button>}
          </div>
        </form>
        {sourceKind === "photo" && photoSession && !preview && (
          <JournalPhotoReview session={photoSession} files={photos} locale={locale} t={t} busy={loading} onSession={acceptPhoto} onContinue={() => void continuePhoto()} onBusy={setPhotoBusy} onDiscard={discardReview} />
        )}
        {preview && (
          <JournalPreviewContent preview={preview} locale={locale} t={t} matching={matching} />
        )}
        <div className="modalActions">
          {sourceKind === "photo" && preview && <button type="button" disabled={busy} onClick={() => discardReview(clearPreview)}>{t("journal.photo.backToExtraction")}</button>}
          {preview && <button type="button" className="btnPrimary" disabled={!fingerprint || matching.loading || !!matching.error || !canReviewJournal(matching.result)} onClick={openFinalReview}>{t("journal.final.title")}</button>}
          <button type="button" disabled={applying} onClick={close}>
            {t(preview ? "button.close" : "button.cancel")}
          </button>
        </div>
        </>}
      </div>
    </div>
    {confirmDialog && <ConfirmDialog dialog={confirmDialog} onConfirm={handleConfirmYes} onCancel={handleConfirmNo} t={t} />}
    </>
  );
}
