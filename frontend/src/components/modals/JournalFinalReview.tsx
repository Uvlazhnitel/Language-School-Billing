import { useCallback, useEffect, useRef, useState } from "react";
import type {
  JournalApplyResult,
  JournalDraftLine,
  JournalFinalReview as Review,
  JournalImportCounts,
  JournalInvoiceReview,
  JournalPairDecision,
  JournalPairReview,
  JournalPrepareRequest,
  JournalPreview,
} from "../../lib/api";
import {
  ApiRequestError,
  AuthRequiredError,
  AuthorizationError,
  ConflictError,
} from "../../lib/api/shared";
import { applyJournalImport, prepareJournalImport } from "../../lib/attendance";
import { prepareJournalPhotos } from "../../lib/journalVision";
import { journalPairKey } from "../../lib/journalApply";
import type { TranslateFn, UiLocale } from "../../lib/i18n";
import { AsyncButtonLabel } from "../AsyncButtonLabel";

export type JournalFinalInput = {
  source: JournalPreview;
  upload: { kind: "excel"; file: File } | { kind: "photo"; id: string; revision: number };
  request: JournalPrepareRequest;
  exclusions: Array<{ name: string; source: string; reason: string }>;
};

function prepareSource(input: JournalFinalInput, review: JournalPrepareRequest, signal: AbortSignal) {
  const { upload, source } = input;
  return upload.kind === "photo"
    ? prepareJournalPhotos(upload.id, upload.revision, review, signal)
    : prepareJournalImport(upload.file, source.teacherId, source.year, source.month, review, signal);
}

type Props = {
  input: JournalFinalInput;
  t: TranslateFn;
  locale: UiLocale;
  onBack: () => void;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
  onApplying?: (applying: boolean) => void;
  onDiscard?: (action: () => void) => void;
  onApplied: (result: JournalApplyResult) => void;
  onViewInvoices: (result: JournalApplyResult) => void;
};

function errorText(error: unknown, t: TranslateFn) {
  let code = "requestFailed";
  if (error instanceof ApiRequestError || error instanceof ConflictError) code = error.code ?? code;
  if (error instanceof AuthRequiredError || error instanceof AuthorizationError)
    code = "permission";
  const key = `journal.error.${code}`;
  const message = t(key);
  return code === "requestFailed" || message === key ? t("journal.final.failed") : message;
}

const countKeys: Array<keyof JournalImportCounts> = [
  "created",
  "updated",
  "unchanged",
  "blocked",
  "excluded",
  "pending",
  "excludedSourceRows",
  "draftCreated",
  "draftUpdated",
  "draftRemoved",
  "draftUnchanged",
  "draftNoLines",
];

function Summary({
  counts,
  teacherHours,
  t,
  quantity,
}: {
  counts: JournalImportCounts;
  teacherHours: number;
  t: TranslateFn;
  quantity: (value: number | null) => string;
}) {
  return (
    <dl className="journalStats">
      {countKeys.map((key) => (
        <div key={key}>
          <dt>{t(`journal.final.count.${key}`)}</dt>
          <dd>{counts[key]}</dd>
        </div>
      ))}
      {counts.photoExcludedItems ? <div><dt>{t("journal.photo.excludedSourceData")}</dt><dd>{counts.photoExcludedItems}</dd></div> : null}
      <div>
        <dt>{t("journal.provisionalTeacherHours")}</dt>
        <dd>{quantity(teacherHours)}</dd>
      </div>
    </dl>
  );
}

function PairRow({
  pair,
  decision,
  update,
  quantity,
  t,
  busy,
}: {
  pair: JournalPairReview;
  decision: JournalPairDecision;
  update: (patch: Partial<JournalPairDecision>) => void;
  quantity: (value: number | null) => string;
  t: TranslateFn;
  busy: boolean;
}) {
  const subscription = pair.billingMode === "subscription";
  const final = decision.excluded
    ? null
    : subscription
      ? (decision.subscriptionQuantity ?? null)
      : pair.importedHours;
  const difference = final === null ? null : final - (pair.existingQuantity ?? 0);
  return (
    <tr>
      <td>
        <strong>{pair.studentName}</strong>
        <br />
        {pair.courseName}
        <br />
        <small>
          {t(`journal.type.${pair.lessonType}`)} · {t(`journal.final.billing.${pair.billingMode}`)}
        </small>
        <details>
          <summary>{t("journal.final.sources", { count: pair.sources.length })}</summary>
          {pair.sources.map((row) => (
            <div key={`${row.sourceSheet}:${row.sourceStartRow}:${row.sourceRow}`}>
              {row.sourceLabel ?? row.sourceSheet}, {t("journal.row", { row: row.sourceRow })} · {row.rawName}
              <ul>
                {row.entries.map((entry) => (
                  <li key={entry.sourceColumn}>
                    {entry.date} · {t("journal.final.column", { column: entry.sourceColumn })} ·{" "}
                    {quantity(entry.hours)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      </td>
      <td>{quantity(pair.existingQuantity)}</td>
      <td>{quantity(pair.importedHours)}</td>
      <td>
        {subscription && !decision.excluded ? (
          <input
            type="number"
            step="0.25"
            min="0"
            aria-label={`${t("journal.final.finalQuantity")} · ${pair.studentName} · ${pair.courseName}`}
            disabled={busy}
            value={decision.subscriptionQuantity ?? ""}
            onChange={(event) =>
              update({
                subscriptionQuantity:
                  event.target.value === "" ? undefined : Number(event.target.value),
                subscriptionConfirmed: false,
                zeroConfirmed: false,
              })
            }
          />
        ) : (
          quantity(final)
        )}
      </td>
      <td>{quantity(difference)}</td>
      <td>
        <strong>{t(`journal.final.status.${decision.excluded ? "excluded" : pair.status}`)}</strong>
        {pair.invoiceStatus && (
          <div>
            <small>{t(`journal.final.invoiceStatus.${pair.invoiceStatus}`)}</small>
          </div>
        )}
        {pair.issues.length > 0 && (
          <ul className="journalFinalIssues">
            {pair.issues.map((issue) => (
              <li key={issue}>{t(`journal.final.issue.${issue}`)}</li>
            ))}
          </ul>
        )}
      </td>
      <td>
        <div className="journalFinalChoices">
          {!decision.excluded && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={decision.complete}
                  disabled={busy}
                  onChange={(e) => update({ complete: e.target.checked })}
                />
                {t("journal.final.complete")}
              </label>
              {pair.sources.length > 1 && (
                <label>
                  <input
                    type="checkbox"
                    checked={decision.overlapConfirmed}
                    disabled={busy}
                    onChange={(e) => update({ overlapConfirmed: e.target.checked })}
                  />
                  {t("journal.final.overlap")}
                </label>
              )}
              {subscription && (
                <label>
                  <input
                    type="checkbox"
                    checked={decision.subscriptionConfirmed}
                    disabled={busy || final === null}
                    onChange={(e) => update({ subscriptionConfirmed: e.target.checked })}
                  />
                  {t("journal.final.subscription")}
                </label>
              )}
              {final === 0 && (
                <label>
                  <input
                    type="checkbox"
                    checked={decision.zeroConfirmed}
                    disabled={busy}
                    onChange={(e) => update({ zeroConfirmed: e.target.checked })}
                  />
                  {t("journal.final.zero")}
                </label>
              )}
            </>
          )}
          <label>
            <input
              type="checkbox"
              checked={decision.excluded}
              disabled={busy}
              onChange={(e) => update({ excluded: e.target.checked })}
            />
            {t("journal.final.exclude")}
          </label>
          {decision.excluded && (
            <input
              aria-label={t("journal.final.exclusionReason")}
              placeholder={t("journal.final.exclusionReason")}
              maxLength={1000}
              disabled={busy}
              value={decision.exclusionReason ?? ""}
              onChange={(e) => update({ exclusionReason: e.target.value })}
            />
          )}
        </div>
      </td>
    </tr>
  );
}

function DraftTotal({
  total,
  lines,
  money,
  quantity,
  t,
}: {
  total: number | null;
  lines: JournalDraftLine[];
  money: (cents: number | null) => string;
  quantity: (value: number | null) => string;
  t: TranslateFn;
}) {
  return (
    <div>
      {money(total)}
      {lines.length > 0 && (
        <details>
          <summary>{t("journal.final.invoiceLines")}</summary>
          <ul>
            {lines.map((line, index) => (
              <li key={index}>
                {line.description} · {quantity(line.qty)} × {money(line.unitPriceCents)} ={" "}
                {money(line.amountCents)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function InvoiceTable({
  invoices,
  money,
  quantity,
  t,
}: {
  invoices: JournalInvoiceReview[];
  money: (cents: number | null) => string;
  quantity: (value: number | null) => string;
  t: TranslateFn;
}) {
  return (
    <div className="tableWrap journalTableWrap">
      <table>
        <thead>
          <tr>
            <th>{t("attendance.student")}</th>
            <th>{t("journal.final.beforeInvoice")}</th>
            <th>{t("journal.final.afterInvoice")}</th>
            <th>{t("attendance.status")}</th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((item) => (
            <tr key={item.studentId}>
              <td>{item.studentName}</td>
              <td>
                <DraftTotal
                  total={item.beforeTotalCents}
                  lines={item.beforeLines}
                  money={money}
                  quantity={quantity}
                  t={t}
                />
              </td>
              <td>
                <DraftTotal
                  total={item.afterTotalCents}
                  lines={item.afterLines}
                  money={money}
                  quantity={quantity}
                  t={t}
                />
              </td>
              <td>{t(`journal.final.invoiceAction.${item.action}`)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function JournalFinalReview({
  input,
  t,
  locale,
  onBack,
  onClose,
  onBusy,
  onApplying,
  onDiscard,
  onApplied,
  onViewInvoices,
}: Props) {
  const [review, setReview] = useState<Review | null>(null);
  const [choices, setChoices] = useState<Record<string, JournalPairDecision>>({});
  const [priorID, setPriorID] = useState("");
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<JournalApplyResult | null>(null);
  const request = useRef<AbortController | null>(null);
  const applyInFlight = useRef(false);
  const appliedCallback = useRef(onApplied);
  appliedCallback.current = onApplied;
  const quantity = (value: number | null) =>
    value === null
      ? "—"
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  const money = (value: number | null) =>
    value === null
      ? "—"
      : new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(value / 100);

  const accept = useCallback((next: Review) => {
    setReview(next);
    setChoices(
      Object.fromEntries(
        next.pairs.map((pair) => [
          journalPairKey(pair),
          next.stale
            ? {
                ...pair.decision,
                complete: false,
                overlapConfirmed: false,
                zeroConfirmed: false,
                subscriptionConfirmed: false,
              }
            : pair.decision,
        ])
      )
    );
    setDirty(next.stale);
    if (next.stale) {
      setPriorID("");
      setNotice("journal.error.staleReview");
    }
    if (next.alreadyApplied) {
      setResult(next.alreadyApplied);
      appliedCallback.current(next.alreadyApplied);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    setReview(null);
    setChoices({});
    setPriorID("");
    setDirty(false);
    setConfirming(false);
    setError("");
    setNotice("");
    setLoading(true);
    onBusy(true);
    void prepareSource(input, input.request, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) accept(next);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(errorText(reason, t));
      })
      .finally(() => {
        if (request.current === controller) {
          request.current = null;
          setLoading(false);
          onBusy(false);
        }
      });
    return () => {
      request.current?.abort();
      request.current = null;
      onBusy(false);
    };
  }, [input, t, accept, onBusy]);

  function update(pair: JournalPairReview, patch: Partial<JournalPairDecision>) {
    setChoices((current) => ({
      ...current,
      [journalPairKey(pair)]: { ...current[journalPairKey(pair)], ...patch },
    }));
    setDirty(true);
    setConfirming(false);
  }

  async function refresh(reset = false) {
    if (loading || applying || request.current || applyInFlight.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    onBusy(true);
    setError("");
    setNotice("");
    setConfirming(false);
    if (reset) setPriorID("");
    try {
      const next = await prepareSource(input, {
          ...input.request,
          pairs: reset ? [] : Object.values(choices),
          reviewedSnapshot: reset ? undefined : review?.snapshotToken,
          priorConfirmedId: reset ? undefined : priorID,
        },
        controller.signal
      );
      if (!controller.signal.aborted) accept(next);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(errorText(reason, t));
        setDirty(true);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
        onBusy(false);
      }
    }
  }

  async function apply() {
    if (!review?.ready || !review.importId || dirty || request.current || applyInFlight.current) return;
    applyInFlight.current = true;
    setApplying(true);
    onApplying?.(true);
    onBusy(true);
    setError("");
    try {
      const applied = await applyJournalImport(review.importId);
      setResult(applied);
      onApplied(applied);
    } catch (reason) {
      setError(errorText(reason, t));
      if (reason instanceof ConflictError) {
        setDirty(true);
        setConfirming(false);
      }
    } finally {
      applyInFlight.current = false;
      setApplying(false);
      onApplying?.(false);
      onBusy(false);
    }
  }

  if (result)
    return (
      <section aria-label={t("journal.final.result")}>
        <h4>
          {t(result.alreadyApplied ? "journal.final.alreadyApplied" : "journal.final.result")}
        </h4>
        <Summary
          counts={result.summary}
          teacherHours={result.provisionalTeacherHours}
          t={t}
          quantity={quantity}
        />
        <div className="modalActions">
          <button type="button" onClick={onClose}>
            {t("button.close")}
          </button>
          <button type="button" className="btnPrimary" onClick={() => onViewInvoices(result)}>
            {t("journal.final.viewInvoices")}
          </button>
        </div>
      </section>
    );
  return (
    <section className="journalFinalReview">
      <h4>{t("journal.final.title")}</h4>
      <p className="formHint">{t("journal.final.hint")}</p>
      {error && (
        <p role="alert" className="formHintError">
          {error}
        </p>
      )}
      {notice && (
        <p role="alert" className="formHintError">
          {t(notice)}
        </p>
      )}
      {loading && <p role="status">{t("label.loading")}</p>}
      {review && (
        <>
          {input.exclusions.length > 0 && (
            <details>
              <summary>{t(input.upload.kind === "photo" ? "journal.photo.excludedSourceData" : "journal.final.count.excludedSourceRows")}</summary>
              <ul>
                {input.exclusions.map((item, index) => (
                  <li key={index}>
                    {item.name} · {item.source} · {item.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {review.prior && (
            <div className="journalPrior">
              <h5>{t("journal.final.prior")}</h5>
              <p>{t("journal.final.priorHint")}</p>
              {review.prior.sharedPhotos?.length ? <p>{t("journal.photo.priorShared")} {review.prior.sharedPhotos.join(", ")}</p> : null}
              <ul>
                {review.prior.pairs.map((pair) => (
                  <li key={journalPairKey(pair)}>
                    {pair.studentName} · {pair.courseName} · {quantity(pair.appliedQuantity)} →{" "}
                    {quantity(pair.currentQuantity)}{" "}
                    {pair.remains && <strong>{t("journal.final.priorRemains")}</strong>}
                  </li>
                ))}
              </ul>
              <label>
                <input
                  type="checkbox"
                  disabled={loading || applying}
                  checked={priorID === review.prior.importId}
                  onChange={(e) => {
                    setPriorID(e.target.checked ? review.prior!.importId : "");
                    setDirty(true);
                    setConfirming(false);
                  }}
                />
                {t("journal.final.priorConfirm")}
              </label>
            </div>
          )}
          <div className="tableWrap journalTableWrap">
            <table>
              <thead>
                <tr>
                  <th>
                    {t("attendance.student")} / {t("attendance.course")}
                  </th>
                  <th>{t("journal.final.existing")}</th>
                  <th>{t("journal.final.imported")}</th>
                  <th>{t("journal.final.finalQuantity")}</th>
                  <th>{t("journal.final.difference")}</th>
                  <th>{t("attendance.status")}</th>
                  <th>{t("journal.final.review")}</th>
                </tr>
              </thead>
              <tbody>
                {review.pairs.map((pair) => (
                  <PairRow
                    key={journalPairKey(pair)}
                    pair={pair}
                    decision={choices[journalPairKey(pair)] ?? pair.decision}
                    update={(patch) => update(pair, patch)}
                    quantity={quantity}
                    t={t}
                    busy={loading || applying}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {dirty && (
            <p role="status" className="journalProvisional">
              {t("journal.final.refreshRequired")}
            </p>
          )}
          <Summary
            counts={review.summary}
            teacherHours={review.provisionalTeacherHours}
            quantity={quantity}
            t={t}
          />
          <h4>{t("journal.final.invoiceProjection")}</h4>
          <InvoiceTable invoices={review.invoices} money={money} quantity={quantity} t={t} />
          {confirming && (
            <div className="journalPrior">
              <p>{t("journal.final.confirmMessage")}</p>
              <button
                type="button"
                className="btnPrimary"
                disabled={applying || dirty}
                onClick={() => void apply()}
              >
                <AsyncButtonLabel
                  busy={applying}
                  label={t("journal.final.confirmApply")}
                  busyLabel={t("label.loading")}
                />
              </button>
              <button type="button" disabled={applying} onClick={() => setConfirming(false)}>
                {t("button.cancel")}
              </button>
            </div>
          )}
        </>
      )}
      <div className="modalActions">
        <button type="button" disabled={applying} onClick={onClose}>{t("button.close")}</button>
        <button type="button" disabled={loading || applying} onClick={onBack}>
          {t("journal.final.back")}
        </button>
        <button type="button" disabled={loading || applying} onClick={() => void refresh(!review)}>
          {t("journal.final.update")}
        </button>
        {review && (
          <button type="button" disabled={loading || applying} onClick={() => onDiscard ? onDiscard(() => void refresh(true)) : void refresh(true)}>
            {t("journal.final.reset")}
          </button>
        )}
        <button
          type="button"
          className="btnPrimary"
          disabled={!review?.ready || dirty || loading || applying || confirming}
          onClick={() => setConfirming(true)}
        >
          {t("journal.final.apply")}
        </button>
      </div>
    </section>
  );
}
