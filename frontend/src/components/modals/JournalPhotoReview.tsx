import { useEffect, useId, useRef, useState } from "react";
import type {
  PhotoBlock,
  PhotoCell,
  PhotoColumn,
  PhotoPage,
  PhotoPageEdit,
  PhotoRow,
  PhotoSession,
  PhotoStatus,
} from "../../lib/api";
import { ApiRequestError, ConflictError } from "../../lib/api/shared";
import {
  getJournalPhotoSession,
  MAX_PHOTOS,
  pageEdit,
  retryJournalPhoto,
  reviewJournalPhotos,
} from "../../lib/journalVision";
import type { TranslateFn, UiLocale } from "../../lib/i18n";
import { AsyncButtonLabel } from "../AsyncButtonLabel";

function photoRequestError(error: unknown, t: TranslateFn) {
  const code =
    error instanceof ApiRequestError || error instanceof ConflictError
      ? error.code
      : "providerFailed";
  const key = `journal.error.${code ?? "providerFailed"}`;
  const translated = t(key);
  return translated === key ? t("journal.error.providerFailed") : translated;
}

function PhotoImage({ file, className }: { file: File; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url ? <img className={className} src={url} alt={file.name} /> : null;
}

export function JournalPhotoPicker({
  files,
  onChange,
  disabled,
  t,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled: boolean;
  t: TranslateFn;
}) {
  const id = useId();
  function move(index: number, offset: number) {
    const next = files.slice();
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    onChange(next);
  }
  return (
    <div className="journalPhotoPicker">
      <label htmlFor={id}>{t("journal.photo.files")}</label>
      <input
        id={id}
        type="file"
        accept="image/jpeg,image/png,.jpg,.jpeg,.png"
        multiple
        disabled={disabled || files.length >= MAX_PHOTOS}
        onChange={(event) => {
          onChange([...files, ...Array.from(event.currentTarget.files ?? [])]);
          event.currentTarget.value = "";
        }}
      />
      <p className="formHint">{t("journal.photo.limits")}</p>
      {files.length > 0 && (
        <div className="journalPhotoThumbnails">
          {files.map((file, index) => (
            <div className="journalPhotoThumbnail" key={`${file.name}:${file.size}:${index}`}>
              <PhotoImage file={file} />
              <strong>
                {index + 1}. {file.name}
              </strong>
              <div className="journalPhotoOrder">
                <button
                  type="button"
                  aria-label={t("journal.photo.moveEarlier", { name: file.name })}
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={t("journal.photo.moveLater", { name: file.name })}
                  disabled={disabled || index === files.length - 1}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(files.filter((_, n) => n !== index))}
                >
                  {t("journal.photo.remove")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const statuses: PhotoStatus[] = ["readable", "blank", "unreadable", "ambiguous"];

function StatusSelect({
  value,
  label,
  onChange,
  disabled,
  t,
}: {
  value: PhotoStatus;
  label: string;
  onChange: (value: PhotoStatus) => void;
  disabled: boolean;
  t: TranslateFn;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as PhotoStatus)}
    >
      {statuses.map((status) => (
        <option key={status} value={status}>
          {t(`journal.photo.status.${status}`)}
        </option>
      ))}
    </select>
  );
}

function Exclusion({
  checked,
  reason,
  label,
  disabled,
  onToggle,
  onReason,
  t,
}: {
  checked: boolean;
  reason?: string;
  label: string;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
  onReason: (value: string) => void;
  t: TranslateFn;
}) {
  return (
    <div className="journalPhotoExclusion">
      <label>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onToggle(event.target.checked)}
        />
        {label}
      </label>
      {checked && (
        <input
          disabled={disabled}
          value={reason ?? ""}
          maxLength={1000}
          aria-label={t("journal.final.exclusionReason")}
          placeholder={t("journal.final.exclusionReason")}
          onChange={(event) => onReason(event.target.value)}
        />
      )}
    </div>
  );
}

function emptyCell(columnId: number): PhotoCell {
  return { columnId, rawValue: "", status: "unreadable" };
}

function BlockEditor({
  block,
  page,
  dirty,
  t,
  locale,
  disabled,
  update,
  nextID,
}: {
  block: PhotoBlock;
  page: PhotoPage;
  dirty: boolean;
  t: TranslateFn;
  locale: UiLocale;
  disabled: boolean;
  update: (block: PhotoBlock) => void;
  nextID: () => number;
}) {
  const total = dirty ? undefined : page.totals.find((item) => item.blockId === block.id);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  function updateColumn(index: number, patch: Partial<PhotoColumn>) {
    update({
      ...block,
      columns: block.columns.map((column, i) => (i === index ? { ...column, ...patch } : column)),
    });
  }
  function updateRow(index: number, patch: Partial<PhotoRow>) {
    update({
      ...block,
      rows: block.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    });
  }
  function updateCell(rowIndex: number, columnId: number, patch: Partial<PhotoCell>) {
    const row = block.rows[rowIndex];
    const previous = row.cells.find((cell) => cell.columnId === columnId) ?? emptyCell(columnId);
    updateRow(rowIndex, {
      cells: [...row.cells.filter((cell) => cell.columnId !== columnId), { ...previous, ...patch }],
    });
  }
  function addRow(after: number) {
    const rows = block.rows.slice();
    rows.splice(after + 1, 0, {
      id: nextID(),
      rawName: "",
      status: "unreadable",
      cells: block.columns.map((column) => emptyCell(column.id)),
    });
    update({ ...block, rows });
  }
  function addColumn(after: number) {
    const id = nextID();
    const columns = block.columns.slice();
    columns.splice(after + 1, 0, { id, rawDate: "", status: "unreadable" });
    update({
      ...block,
      columns,
      rows: block.rows.map((row) => ({ ...row, cells: [...row.cells, emptyCell(id)] })),
    });
  }
  const locked = disabled || Boolean(block.excluded);
  return (
    <section className="journalPhotoBlock">
      <div className="journalPhotoBlockHeader">
        <h5>{t("journal.block", { number: block.id > 0 ? block.id : block.rows.length })}</h5>
        <input
          aria-label={t("journal.photo.blockLabel")}
          placeholder={t("journal.photo.blockLabel")}
          value={block.label}
          disabled={locked}
          onChange={(event) => update({ ...block, label: event.target.value })}
        />
        {total && (
          <small>
            {t(`journal.type.${total.lessonType}`)} · {t("journal.teacherHours")}{" "}
            {number.format(total.teacherHours)}
          </small>
        )}
      </div>
      {block.incomplete && <p className="journalProvisional">{t("journal.photo.cropped")}</p>}
      <Exclusion
        checked={Boolean(block.excluded)}
        reason={block.reason}
        label={t("journal.photo.excludeBlock")}
        disabled={disabled}
        onToggle={(value) => update({ ...block, excluded: value })}
        onReason={(reason) => update({ ...block, reason })}
        t={t}
      />
      {!block.excluded && (
        <>
          <div className="tableWrap journalPhotoTable">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("attendance.student")}</th>
                  {block.columns.map((column, index) => (
                    <th
                      scope="col"
                      key={column.id}
                      className={column.excluded ? "journalPhotoExcluded" : ""}
                    >
                      <small>{t("journal.final.column", { column: column.id })}</small>
                      <input
                        aria-label={t("journal.photo.dateColumn", { column: column.id })}
                        value={column.rawDate}
                        placeholder={t("journal.photo.date")}
                        disabled={locked || column.excluded}
                        onChange={(event) =>
                          updateColumn(index, {
                            rawDate: event.target.value,
                            status: event.target.value ? "readable" : "unreadable",
                          })
                        }
                      />
                      <StatusSelect
                        value={column.status}
                        label={t("journal.photo.dateStatus", { column: column.id })}
                        disabled={locked || Boolean(column.excluded)}
                        onChange={(status) => updateColumn(index, { status })}
                        t={t}
                      />
                      <Exclusion
                        checked={Boolean(column.excluded)}
                        reason={column.reason}
                        label={t("journal.photo.excludeColumn")}
                        disabled={locked}
                        onToggle={(value) => updateColumn(index, { excluded: value })}
                        onReason={(reason) => updateColumn(index, { reason })}
                        t={t}
                      />
                      <button
                        type="button"
                        disabled={locked || block.columns.length >= 40}
                        onClick={() => addColumn(index)}
                      >
                        {t("journal.photo.insertColumn")}
                      </button>
                    </th>
                  ))}
                  <th scope="col">{t("attendance.total")}</th>
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, index) => {
                  const omitted = Boolean(row.excluded || row.removed);
                  const rowTotal = total?.rows.find((item) => item.rowId === row.id);
                  return (
                    <tr key={row.id} className={omitted ? "journalPhotoExcluded" : ""}>
                      <th scope="row">
                        <small>{t("journal.row", { row: row.id })}</small>
                        <input
                          aria-label={t("journal.photo.studentName", { row: row.id })}
                          value={row.rawName}
                          placeholder={t("attendance.student")}
                          disabled={locked || omitted}
                          onChange={(event) =>
                            updateRow(index, {
                              rawName: event.target.value,
                              status: event.target.value ? "readable" : "unreadable",
                            })
                          }
                        />
                        <StatusSelect
                          value={row.status}
                          label={t("journal.photo.nameStatus", { row: row.id })}
                          disabled={locked || omitted}
                          onChange={(status) => updateRow(index, { status })}
                          t={t}
                        />
                        <Exclusion
                          checked={Boolean(row.excluded)}
                          reason={row.reason}
                          label={t("journal.photo.excludeRow")}
                          disabled={locked || Boolean(row.removed)}
                          onToggle={(value) =>
                            updateRow(index, { excluded: value, removed: false })
                          }
                          onReason={(reason) => updateRow(index, { reason })}
                          t={t}
                        />
                        <Exclusion
                          checked={Boolean(row.removed)}
                          reason={row.reason}
                          label={t("journal.photo.removeFalseRow")}
                          disabled={locked || Boolean(row.excluded)}
                          onToggle={(value) =>
                            updateRow(index, { removed: value, excluded: false })
                          }
                          onReason={(reason) => updateRow(index, { reason })}
                          t={t}
                        />
                        <button type="button" disabled={locked} onClick={() => addRow(index)}>
                          {t("journal.photo.insertRow")}
                        </button>
                      </th>
                      {block.columns.map((column) => {
                        const cell =
                          row.cells.find((value) => value.columnId === column.id) ??
                          emptyCell(column.id);
                        const inactive = locked || omitted || Boolean(column.excluded);
                        const unknown = cell.status === "unreadable" || cell.status === "ambiguous";
                        const label = t("journal.photo.cell", { row: row.id, column: column.id });
                        return (
                          <td
                            key={column.id}
                            className={unknown && !inactive ? "journalPhotoUnknown" : ""}
                          >
                            <input
                              aria-label={label}
                              inputMode="decimal"
                              value={cell.rawValue}
                              placeholder={unknown ? "?" : "—"}
                              disabled={inactive}
                              onChange={(event) =>
                                updateCell(index, column.id, {
                                  rawValue: event.target.value,
                                  status: event.target.value ? "readable" : "unreadable",
                                })
                              }
                            />
                            <StatusSelect
                              value={cell.status}
                              label={t("journal.photo.cellStatus", {
                                row: row.id,
                                column: column.id,
                              })}
                              disabled={inactive}
                              onChange={(status) =>
                                updateCell(
                                  index,
                                  column.id,
                                  status === "blank" ? { status, rawValue: "" } : { status }
                                )
                              }
                              t={t}
                            />
                          </td>
                        );
                      })}
                      <td>
                        {rowTotal ? number.format(rowTotal.hours) : "—"}
                        {rowTotal && !rowTotal.complete && (
                          <small className="journalProvisional">
                            {t("journal.photo.incompleteTotal")}
                          </small>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="journalPhotoOrder">
            <button type="button" disabled={locked} onClick={() => addRow(block.rows.length - 1)}>
              {t("journal.photo.addRow")}
            </button>
            <button
              type="button"
              disabled={locked || block.columns.length >= 40}
              onClick={() => addColumn(block.columns.length - 1)}
            >
              {t("journal.photo.addColumn")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

type ReviewProps = {
  session: PhotoSession;
  files: File[];
  t: TranslateFn;
  locale: UiLocale;
  busy: boolean;
  onSession: (session: PhotoSession) => void;
  onContinue: () => void;
  onBusy?: (busy: boolean) => void;
  onDiscard?: (action: () => void) => void;
};

export function JournalPhotoReview({
  session,
  files,
  t,
  locale,
  busy,
  onSession,
  onContinue,
  onBusy,
  onDiscard,
}: ReviewProps) {
  const [edits, setEdits] = useState<PhotoPageEdit[]>(() => session.pages.map(pageEdit));
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [overlapConfirmed, setOverlapConfirmed] = useState(session.overlapsConfirmed);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const counter = useRef(-1);
  const request = useRef<AbortController | null>(null);
  const nextID = () => counter.current--;
  useEffect(() => {
    setEdits(session.pages.map(pageEdit));
    setOverlapConfirmed(session.overlapsConfirmed);
    setDirty(false);
  }, [session]);
  useEffect(() => () => { request.current?.abort(); request.current = null; onBusy?.(false); }, [onBusy]);
  const page = session.pages[active];
  const edit = edits[active];
  const disabled = pending || busy;

  function updatePage(patch: Partial<PhotoPageEdit>, contentsChanged = true) {
    setEdits((current) =>
      current.map((item, index) =>
        index === active
          ? { ...item, ...patch, ...(contentsChanged ? { confirmed: false } : {}) }
          : item
      )
    );
    setDirty(true);
    if (contentsChanged) setOverlapConfirmed(false);
  }

  async function perform(operation: (signal: AbortSignal) => Promise<PhotoSession>) {
    if (disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    onBusy?.(true);
    setError("");
    try {
      const updated = await operation(controller.signal);
      if (!controller.signal.aborted) onSession(updated);
    } catch (reason) {
      if (!controller.signal.aborted) setError(photoRequestError(reason, t));
    } finally {
      if (request.current === controller) { request.current = null; setPending(false); onBusy?.(false); }
    }
  }

  function save() {
    void perform((signal) =>
      reviewJournalPhotos(
        session.id,
        { revision: session.revision, pages: edits, confirmOverlaps: overlapConfirmed },
        signal
      )
    );
  }

  if (!page || !edit) return null;
  const pageFile = files[active];
  const canConfirm =
    page.status === "recognized" &&
    !edit.excluded &&
    !dirty &&
    page.issues.every((issue) => issue.code === "pageUnconfirmed");
  return (
    <section className="journalPhotoReview" aria-label={t("journal.photo.review")}>
      <h4>{t("journal.photo.review")}</h4>
      <p className="formHint">{t("journal.photo.reviewHint")}</p>
      <div className="journalPhotoTabs" role="group" aria-label={t("journal.photo.files")}>
        {session.pages.map((item, index) => (
          <button
            key={item.hash}
            type="button"
            aria-pressed={active === index}
            disabled={disabled}
            onClick={() => {
              setActive(index);
              setZoom(false);
            }}
          >
            {index + 1}. {item.filename} ·{" "}
            {t(
              item.excluded
                ? "journal.photo.excluded"
                : item.confirmed
                  ? "journal.photo.confirmed"
                  : `journal.photo.page.${item.status}`
            )}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="formHintError">
          {error}
        </p>
      )}
      {pending && <p role="status">{t("label.loading")}</p>}
      <div className="journalPhotoSplit">
        <div className="journalPhotoOriginal">
          <div className="journalPhotoOrder">
            <strong>{page.filename}</strong>
            <button type="button" onClick={() => setZoom(!zoom)}>
              {t(zoom ? "journal.photo.fit" : "journal.photo.zoom")}
            </button>
          </div>
          <div className={`journalPhotoImageWrap ${zoom ? "journalPhotoZoomed" : ""}`}>
            {pageFile && <PhotoImage file={pageFile} />}
          </div>
        </div>
        <div className="journalPhotoExtraction">
          {page.errorCode && (
            <p className="formHintError" role="alert">
              {t(`journal.error.${page.errorCode}`)}
            </p>
          )}
          {page.incomplete && <p className="journalProvisional">{t("journal.photo.cropped")}</p>}
          <Exclusion
            checked={edit.excluded}
            reason={edit.reason}
            label={t("journal.photo.excludePage")}
            disabled={disabled}
            onToggle={(excluded) => updatePage({ excluded })}
            onReason={(reason) => updatePage({ reason })}
            t={t}
          />
          {!edit.excluded && (
            <>
              <button
                type="button"
                disabled={disabled || dirty || !pageFile}
                onClick={() =>
                  void perform((signal) =>
                    retryJournalPhoto(session.id, session.revision, pageFile!, signal)
                  )
                }
              >
                {t(
                  page.status === "recognized"
                    ? "journal.photo.recognizeAgain"
                    : "journal.photo.retryPage"
                )}
              </button>
              {page.status === "recognized" && (
                <>
                  {edit.blocks.map((block, index) => (
                    <BlockEditor
                      key={block.id}
                      block={block}
                      page={page}
                      dirty={dirty}
                      locale={locale}
                      t={t}
                      disabled={disabled}
                      nextID={nextID}
                      update={(updated) =>
                        updatePage({
                          blocks: edit.blocks.map((item, i) => (i === index ? updated : item)),
                        })
                      }
                    />
                  ))}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      const columnId = nextID();
                      updatePage({
                        blocks: [
                          ...edit.blocks,
                          {
                            id: nextID(),
                            label: "",
                            incomplete: false,
                            columns: [{ id: columnId, rawDate: "", status: "unreadable" }],
                            rows: [
                              {
                                id: nextID(),
                                rawName: "",
                                status: "unreadable",
                                cells: [emptyCell(columnId)],
                              },
                            ],
                          },
                        ],
                      });
                    }}
                  >
                    {t("journal.photo.addBlock")}
                  </button>
                </>
              )}
              <label className="journalPhotoConfirm">
                <input
                  type="checkbox"
                  checked={edit.confirmed}
                  disabled={disabled || (!canConfirm && !edit.confirmed)}
                  onChange={(event) => updatePage({ confirmed: event.target.checked }, false)}
                />
                {t("journal.photo.confirmPage")}
              </label>
            </>
          )}
          {!dirty && page.issues.length > 0 && (
            <ul className="journalFinalIssues">
              {page.issues.map((issue, index) => (
                <li key={index}>
                  {issue.blockId ? `#${issue.blockId} · ` : ""}
                  {issue.rowId ? `${t("journal.row", { row: issue.rowId })} · ` : ""}
                  {issue.columnId
                    ? `${t("journal.final.column", { column: issue.columnId })} · `
                    : ""}
                  {t(`journal.photo.issue.${issue.code}`)}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {session.overlaps.length > 0 && (
        <div className="journalPrior">
          <strong>{t("journal.photo.overlap")}</strong>
          <ul>
            {session.overlaps.map((item, index) => (
              <li key={index}>
                {session.pages.find((p) => p.hash === item.firstHash)?.filename} #{item.firstBlock}{" "}
                · {session.pages.find((p) => p.hash === item.secondHash)?.filename} #
                {item.secondBlock}
              </li>
            ))}
          </ul>
          <label>
            <input
              type="checkbox"
              checked={overlapConfirmed}
              disabled={disabled}
              onChange={(event) => {
                setOverlapConfirmed(event.target.checked);
                setDirty(true);
              }}
            />
            {t("journal.photo.confirmOverlap")}
          </label>
        </div>
      )}
      <p className="formHint">
        {t("journal.photo.usage", {
          count: session.usage.requests,
          model: session.usage.model || "—",
          input: session.usage.inputTokens,
          output: session.usage.outputTokens,
        })}
      </p>
      {dirty && (
        <p role="status" className="journalProvisional">
          {t("journal.photo.saveHint")}
        </p>
      )}
      <div className="modalActions">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            const reload = () => void perform((signal) => getJournalPhotoSession(session.id, signal));
            if (dirty && onDiscard) onDiscard(reload); else reload();
          }}
        >
          {t("journal.photo.reload")}
        </button>
        <button type="button" disabled={disabled || !dirty} onClick={save}>
          <AsyncButtonLabel
            busy={pending}
            label={t("journal.photo.save")}
            busyLabel={t("label.loading")}
          />
        </button>
        <button
          type="button"
          className="btnPrimary"
          disabled={disabled || dirty || !session.ready}
          onClick={onContinue}
        >
          {t("journal.photo.toMatching")}
        </button>
      </div>
    </section>
  );
}
