import { useEffect, useId, useRef, useState } from "react";
import { getTransport } from "../../lib/api";
import type {
  HistoryBlock,
  HistoryInvoiceLine,
  HistoryPhotos,
  JournalHistoryDetail,
  JournalHistoryFilter,
  JournalHistoryList,
  JournalHistoryRow,
} from "../../lib/api/journalHistory";
import { ApiRequestError } from "../../lib/api/shared";
import { getMonthNames, type TranslateFn, type UiLocale } from "../../lib/i18n";

type DisplayProps = { t: TranslateFn; locale: UiLocale };
type Props = DisplayProps & { year: number; month: number; onClose: () => void };

function display(locale: UiLocale, t: TranslateFn) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const currency = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });
  const missing = t("journal.history.unavailable");
  return {
    missing,
    hours: (value: number | null | undefined) => (value == null ? "—" : number.format(value)),
    money: (value: number | null | undefined) =>
      value == null ? "—" : currency.format(value / 100),
    datetime: (value?: string) =>
      value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : missing,
    period: (year: number, month: number) =>
      getMonthNames(locale)[month - 1] ? `${getMonthNames(locale)[month - 1]} ${year}` : missing,
    label: (key: string) => {
      const result = t(key);
      return result === key ? missing : result;
    },
    person: (name?: string, id?: number) => name || (id ? `${missing} (#${id})` : missing),
  };
}

type Display = ReturnType<typeof display>;

function Source({ row, t, f }: { row: JournalHistoryRow; t: TranslateFn; f: Display }) {
  return (
    <>
      <strong>
        {row.sourceType === "photo"
          ? row.photoCount == null
            ? t("journal.photo.photos")
            : t("journal.history.photoCount", { count: row.photoCount })
          : row.sourceFilename || f.missing}
      </strong>
      <small>
        {f.label(`journal.history.source.${row.sourceType}`)}
        {row.sourceFingerprint ? ` · ${row.sourceFingerprint}` : ""} · {row.importId.slice(0, 8)}
      </small>
    </>
  );
}

function Status({ row, t, f }: { row: JournalHistoryRow; t: TranslateFn; f: Display }) {
  return (
    <span className="journalHistoryStatus">
      {f.label(`journal.history.status.${row.status}`)}
      {row.teacherHoursStatus && (
        <small className="journalHistoryBadge">
          {t(`journal.history.teacherHours.${row.teacherHoursStatus}`)}
        </small>
      )}
    </span>
  );
}

export function JournalHistoryTable({
  rows,
  t,
  locale,
  onOpen,
}: DisplayProps & { rows: JournalHistoryRow[]; onOpen: (id: string) => void }) {
  const f = display(locale, t);
  return (
    <div className="tableWrap journalHistoryTableWrap">
      <table className="journalHistoryTable">
        <thead>
          <tr>
            {[
              "journal.history.date",
              "field.teacher",
              "journal.photo.source",
              "journal.history.students",
              "journal.studentHours",
              "journal.history.provisionalHours",
              "field.status",
            ].map((key) => (
              <th key={key} scope="col">
                {t(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.importId}>
              <td data-label={t("journal.history.date")}>
                <button className="linkButton" type="button" onClick={() => onOpen(row.importId)}>
                  {f.datetime(row.status === "applied" ? row.appliedAt : row.createdAt)}
                </button>
                <small>{f.person(row.administrator, row.administratorId)}</small>
              </td>
              <td data-label={t("field.teacher")}>
                <strong>{f.person(row.teacherName, row.teacherId)}</strong>
                <small>{f.period(row.year, row.month)}</small>
              </td>
              <td data-label={t("journal.photo.source")}>
                <Source row={row} t={t} f={f} />
              </td>
              <td data-label={t("journal.history.students")}>{f.hours(row.processedStudents)}</td>
              <td data-label={t("journal.studentHours")}>{f.hours(row.studentHours)}</td>
              <td data-label={t("journal.history.provisionalHours")}>
                {f.hours(row.provisionalTeacherHours)}
              </td>
              <td data-label={t("field.status")}>
                <Status row={row} t={t} f={f} />
                <button type="button" className="linkButton" onClick={() => onOpen(row.importId)}>
                  {t("journal.history.details")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function JournalHistoryModal({ year, month, locale, t, onClose }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selectedYear, setSelectedYear] = useState(String(year));
  const [selectedMonth, setSelectedMonth] = useState(month);
  const [allPeriods, setAllPeriods] = useState(false);
  const [teacherId, setTeacherId] = useState(0);
  const [status, setStatus] = useState<NonNullable<JournalHistoryFilter["status"]>>("applied");
  const [sourceType, setSourceType] = useState<JournalHistoryFilter["sourceType"]>();
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<JournalHistoryList | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JournalHistoryDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailRevision, setDetailRevision] = useState(0);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const validYear = /^\d{1,4}$/.test(selectedYear) && Number(selectedYear) >= 1;
  const f = display(locale, t);

  useEffect(() => {
    const element = dialog.current;
    const focused = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => {
      element?.close();
      focused?.focus();
    };
  }, []);
  useEffect(() => {
    if (!allPeriods && !validYear) {
      setListLoading(false);
      return;
    }
    const controller = new AbortController();
    setListLoading(true);
    setListError("");
    const filter: JournalHistoryFilter = {
      status,
      offset,
      sourceType,
      teacherId: teacherId || undefined,
      ...(allPeriods ? {} : { year: Number(selectedYear), month: selectedMonth }),
    };
    void getTransport()
      .then((api) => api.listJournalHistory(filter, controller.signal))
      .then((result) => {
        if (!controller.signal.aborted) setList(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setListError(
            error instanceof ApiRequestError && error.code === "invalidHistoryFilter"
              ? "journal.history.invalidFilter"
              : "journal.history.loadError"
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setListLoading(false);
      });
    return () => controller.abort();
  }, [
    selectedYear,
    selectedMonth,
    allPeriods,
    teacherId,
    status,
    sourceType,
    offset,
    revision,
    validYear,
  ]);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setDetail(null);
    setDetailError("");
    void getTransport()
      .then((api) => api.getJournalHistory(selectedId, controller.signal))
      .then((result) => {
        if (!controller.signal.aborted) {
          setDetail(result);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setDetailError("journal.history.detailError");
      });
    return () => controller.abort();
  }, [selectedId, detailRevision]);
  useEffect(() => {
    if (detail) detailTitle.current?.focus();
  }, [detail]);
  const resetPage = () => setOffset(0);
  function open(id: string) {
    setDetail(null);
    setDetailError("");
    setSelectedId(id);
  }
  function back() {
    setSelectedId(null);
    setDetail(null);
  }
  const hasList = !!list && !listLoading && !listError && (allPeriods || validYear);
  return (
    <dialog
      className="modalBody modalBodyWide journalHistoryDialog"
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="journalHistoryHeading">
        <h3 id={titleId}>{t("journal.history.title")}</h3>
        <button type="button" onClick={onClose}>
          {t("button.close")}
        </button>
      </div>
      {selectedId ? (
        <>
          <button type="button" className="linkButton" onClick={back}>
            {t("journal.history.back")}
          </button>
          {detailError ? (
            <p role="alert">
              {t(detailError)}{" "}
              <button onClick={() => setDetailRevision((n) => n + 1)}>{t("work.retry")}</button>
            </p>
          ) : !detail ? (
            <p role="status">{t("label.loading")}</p>
          ) : (
            <>
              <h4 tabIndex={-1} ref={detailTitle}>
                {t("journal.history.details")}
              </h4>
              <JournalHistoryDetailView detail={detail} locale={locale} t={t} />
            </>
          )}
        </>
      ) : (
        <>
          <div className="journalHistoryFilters">
            <label>
              <input
                type="checkbox"
                checked={allPeriods}
                onChange={(event) => {
                  setAllPeriods(event.target.checked);
                  resetPage();
                }}
              />{" "}
              {t("journal.history.allPeriods")}
            </label>
            <label>
              {t("field.month")}{" "}
              <select
                value={selectedMonth}
                disabled={allPeriods}
                onChange={(event) => {
                  setSelectedMonth(Number(event.target.value));
                  resetPage();
                }}
              >
                {getMonthNames(locale).map((name, index) => (
                  <option key={index} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("field.year")}{" "}
              <input
                type="number"
                min="1"
                max="9999"
                value={selectedYear}
                disabled={allPeriods}
                onChange={(event) => {
                  setSelectedYear(event.target.value);
                  resetPage();
                }}
              />
            </label>
            <label>
              {t("field.teacher")}{" "}
              <select
                value={teacherId}
                onChange={(event) => {
                  setTeacherId(Number(event.target.value));
                  resetPage();
                }}
              >
                <option value={0}>{t("attendance.allTeachers")}</option>
                {list?.teachers.map((teacher) => (
                  <option key={teacher.id} value={teacher.id}>
                    {f.person(teacher.name, teacher.id)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("journal.photo.source")}{" "}
              <select
                value={sourceType ?? ""}
                onChange={(event) => {
                  setSourceType(
                    (event.target.value || undefined) as JournalHistoryFilter["sourceType"]
                  );
                  resetPage();
                }}
              >
                <option value="">{t("work.all")}</option>
                <option value="xlsx">{t("journal.history.source.xlsx")}</option>
                <option value="photo">{t("journal.history.source.photo")}</option>
              </select>
            </label>
            <label>
              {t("field.status")}{" "}
              <select
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value as typeof status);
                  resetPage();
                }}
              >
                <option value="applied">{t("journal.history.status.applied")}</option>
                <option value="prepared">{t("journal.history.status.prepared")}</option>
                <option value="all">{t("work.all")}</option>
              </select>
            </label>
          </div>
          <p className="mutedInline">{t("journal.history.hint")}</p>
          {!allPeriods && !validYear ? (
            <p role="alert">{t("journal.error.invalidPeriod")}</p>
          ) : listLoading ? (
            <p role="status">{t("label.loading")}</p>
          ) : listError ? (
            <p role="alert">
              {t(listError)}{" "}
              <button onClick={() => setRevision((n) => n + 1)}>{t("work.retry")}</button>
            </p>
          ) : null}
          {hasList && list && (
            <>
              {list.items.length ? (
                <JournalHistoryTable rows={list.items} t={t} locale={locale} onOpen={open} />
              ) : (
                <p>{t("journal.history.empty")}</p>
              )}
              {(offset > 0 || list.nextOffset !== null) && (
                <div className="modalActions">
                  <button
                    disabled={list.previousOffset == null}
                    onClick={() => setOffset(list.previousOffset ?? 0)}
                  >
                    {t("journal.history.previous")}
                  </button>
                  <button
                    disabled={list.nextOffset === null}
                    onClick={() => setOffset(list.nextOffset ?? 0)}
                  >
                    {t("journal.history.next")}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </dialog>
  );
}

function Stats({ values }: { values: [string, string][] }) {
  return (
    <dl className="journalStats">
      {values.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Unavailable({ t }: { t: TranslateFn }) {
  return <p className="mutedInline">{t("journal.history.unavailable")}</p>;
}

function BlockDetail({
  block,
  index,
  t,
  f,
}: {
  block: HistoryBlock;
  index: number;
  t: TranslateFn;
  f: Display;
}) {
  return (
    <details className="journalBlock">
      <summary>
        <span>
          <strong>
            {t("journal.block", { number: index + 1 })} ·{" "}
            {f.label(`journal.type.${block.lessonType}`)}
          </strong>
          <small>
            {block.sourceLabel || block.sourceSheet} ·{" "}
            {t("journal.row", { row: block.sourceStartRow })}
          </small>
        </span>
        <span>
          {t("journal.teacherHours")} · {f.hours(block.teacherHours)}
        </span>
      </summary>
      <p>
        {t("field.course")} · {f.person(block.courseName, block.courseId)}{" "}
        {block.provisional && <small>{t("journal.provisional")}</small>}
      </p>
      {!block.students || !block.lessonColumns ? (
        <Unavailable t={t} />
      ) : (
        <div className="tableWrap journalTableWrap">
          <table>
            <thead>
              <tr>
                <th>{t("attendance.student")}</th>
                {block.lessonColumns.map((column, i) => (
                  <th key={`${column.sourceColumn}-${i}`} scope="col">
                    {column.date}
                    <small>{t("journal.final.column", { column: column.sourceColumn })}</small>
                  </th>
                ))}
                <th>{t("attendance.total")}</th>
              </tr>
            </thead>
            <tbody>
              {block.students.map((student, i) => (
                <tr key={`${student.sourceRow}-${i}`}>
                  <th scope="row">
                    {student.rawName || f.missing}
                    <small>{t("journal.row", { row: student.sourceRow })}</small>
                    {student.studentId ? (
                      <small>{f.person(student.studentName, student.studentId)}</small>
                    ) : null}
                    {student.excluded && (
                      <small>
                        {t("journal.match.student.excluded")} ·{" "}
                        {student.exclusionReason || f.missing}
                      </small>
                    )}
                    {student.billingExcluded && (
                      <small>
                        {t("journal.history.billingExcluded")} ·{" "}
                        {student.billingExclusionReason || f.missing}
                      </small>
                    )}
                    {student.excluded == null && (
                      <small>{t("journal.history.matchUnavailable")}</small>
                    )}
                  </th>
                  {block.lessonColumns!.map((column, j) => (
                    <td key={`${column.sourceColumn}-${j}`}>
                      {f.hours(
                        student.attendanceEntries?.find(
                          (entry) => entry.sourceColumn === column.sourceColumn
                        )?.hours
                      )}
                    </td>
                  ))}
                  <td>{f.hours(student.totalHours)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

function InvoiceLines({
  lines,
  f,
  t,
}: {
  lines: HistoryInvoiceLine[] | null;
  f: Display;
  t: TranslateFn;
}) {
  return lines === null ? (
    <Unavailable t={t} />
  ) : lines.length === 0 ? (
    <p>{t("journal.history.none")}</p>
  ) : (
    <ul>
      {lines.map((line, i) => (
        <li key={i}>
          {line.description || f.missing} · {f.hours(line.qty)} × {f.money(line.unitPriceCents)} ={" "}
          {f.money(line.amountCents)}
        </li>
      ))}
    </ul>
  );
}

function PhotoDetails({ photos, t, f }: { photos: HistoryPhotos; t: TranslateFn; f: Display }) {
  return (
    <section className="journalHistorySection">
      <h4>{t("journal.history.photos")}</h4>
      {photos.usage ? (
        <Stats
          values={[
            [t("journal.history.model"), photos.usage.model || f.missing],
            [t("journal.history.requests"), f.hours(photos.usage.requests)],
            [t("journal.history.inputTokens"), f.hours(photos.usage.inputTokens)],
            [t("journal.history.outputTokens"), f.hours(photos.usage.outputTokens)],
          ]}
        />
      ) : (
        <Unavailable t={t} />
      )}
      {photos.images === null ? (
        <Unavailable t={t} />
      ) : (
        <ul>
          {photos.images.map((image, index) => (
            <li key={index}>
              {image.filename || f.missing} ·{" "}
              {image.included == null
                ? f.missing
                : image.included
                  ? t("journal.history.billingIncluded")
                  : t("journal.history.billingExcluded")}
              {image.exclusionReason && ` · ${image.exclusionReason}`}
            </li>
          ))}
        </ul>
      )}
      {photos.overlapCount != null && (
        <p>
          {t("journal.history.photoOverlaps", { count: photos.overlapCount })}{" "}
          {photos.overlapsConfirmed && t("journal.photo.confirmed")}
        </p>
      )}
      {photos.pages === null ? (
        <Unavailable t={t} />
      ) : (
        photos.pages.map((page, index) => (
          <details className="journalBlock" key={index}>
            <summary>
              {page.filename || f.missing} · {f.label(`journal.photo.page.${page.status}`)}
              {page.confirmed && ` · ${t("journal.photo.confirmed")}`}
              {page.excluded && ` · ${t("journal.photo.excluded")}`}
            </summary>
            {page.reason && (
              <p>
                {t("journal.final.exclusionReason")} · {page.reason}
              </p>
            )}
            {page.errorCode && <p>{f.label(`journal.error.${page.errorCode}`)}</p>}
            {page.incomplete && <p>{t("journal.provisional")}</p>}
            {page.reviewChanged && <p>{t("journal.history.photoCorrected")}</p>}
            {page.exclusions === null ? (
              <Unavailable t={t} />
            ) : (
              page.exclusions.length > 0 && (
                <ul>
                  {page.exclusions.map((item, i) => (
                    <li key={i}>
                      {f.label(`journal.history.exclusion.${item.kind}`)} ·{" "}
                      {t("journal.block", { number: item.block })}
                      {item.row != null && ` · ${t("journal.row", { row: item.row })}`}
                      {item.column != null &&
                        ` · ${t("journal.final.column", { column: item.column })}`}
                      {item.label && ` · ${item.label}`} · {item.reason || f.missing}
                    </li>
                  ))}
                </ul>
              )
            )}
          </details>
        ))
      )}
    </section>
  );
}

export function JournalHistoryDetailView({
  detail,
  locale,
  t,
}: DisplayProps & { detail: JournalHistoryDetail }) {
  const f = display(locale, t);
  return (
    <div className="journalHistoryDetail">
      <div className="journalHistoryHeading">
        <Source row={detail} t={t} f={f} />
        <Status row={detail} t={t} f={f} />
      </div>
      <Stats
        values={[
          [t("field.teacher"), f.person(detail.teacherName, detail.teacherId)],
          [t("work.period"), f.period(detail.year, detail.month)],
          [t("journal.history.preparedDate"), f.datetime(detail.createdAt)],
          [
            t("journal.history.appliedDate"),
            detail.status === "applied" ? f.datetime(detail.appliedAt) : "—",
          ],
          [
            t("journal.history.administrator"),
            f.person(detail.administrator, detail.administratorId),
          ],
          [t("journal.history.students"), f.hours(detail.processedStudents)],
          [t("journal.studentHours"), f.hours(detail.studentHours)],
          [t("journal.history.provisionalHours"), f.hours(detail.provisionalTeacherHours)],
        ]}
      />
      <p>
        <small>
          {t("journal.history.importId")} · {detail.importId}
        </small>
        {detail.priorImportId && (
          <small>
            {" "}
            · {t("journal.final.prior")} · {detail.priorImportId}
          </small>
        )}
      </p>
      <p className="formHint">{t("journal.history.retained")}</p>
      {detail.status === "prepared" && <p className="formHint">{t("journal.history.planned")}</p>}
      <section className="journalHistorySection">
        <h4>{t("journal.history.outcomes")}</h4>
        {detail.counts ? (
          <Stats
            values={Object.entries(detail.counts).map(([key, value]) => [
              key === "photoExcludedItems"
                ? t("journal.photo.excludedSourceData")
                : f.label(`journal.final.count.${key}`),
              f.hours(value),
            ])}
          />
        ) : (
          <Unavailable t={t} />
        )}
      </section>
      <section className="journalHistorySection">
        <h4>{t("journal.history.sourceTeaching")}</h4>
        <Stats
          values={[
            [t("teacherHours.groupHours"), f.hours(detail.sourceGroupHours)],
            [t("teacherHours.individualHours"), f.hours(detail.sourceIndividualHours)],
            [t("teacherHours.totalHours"), f.hours(detail.sourceTeacherHours)],
          ]}
        />
        {detail.sourceProvisional && <p>{t("journal.provisional")}</p>}
        {detail.blocks === null ? (
          <Unavailable t={t} />
        ) : (
          detail.blocks.map((block, index) => (
            <BlockDetail
              key={`${block.sourceSheet}-${block.sourceStartRow}-${index}`}
              block={block}
              index={index}
              t={t}
              f={f}
            />
          ))
        )}
      </section>
      <section className="journalHistorySection">
        <h4>{t("journal.history.attendanceChanges")}</h4>
        {detail.pairs === null ? (
          <Unavailable t={t} />
        ) : detail.pairs.length === 0 ? (
          <p>{t("journal.history.none")}</p>
        ) : (
          <div className="tableWrap journalTableWrap">
            <table>
              <thead>
                <tr>
                  {[
                    "attendance.student",
                    "field.course",
                    "journal.final.imported",
                    "journal.final.existing",
                    "journal.final.finalQuantity",
                    "journal.final.difference",
                    "field.status",
                  ].map((key) => (
                    <th key={key}>{t(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.pairs.map((pair, index) => (
                  <tr key={`${pair.studentId}-${pair.courseId}-${index}`}>
                    <td>{f.person(pair.studentName, pair.studentId)}</td>
                    <td>
                      {f.person(pair.courseName, pair.courseId)}
                      <small>
                        {f.label(`journal.type.${pair.lessonType}`)} ·{" "}
                        {f.label(`journal.final.billing.${pair.billingMode}`)}
                      </small>
                    </td>
                    <td>{f.hours(pair.importedHours)}</td>
                    <td>{f.hours(pair.existingQuantity)}</td>
                    <td>{f.hours(pair.finalQuantity)}</td>
                    <td>{f.hours(pair.difference)}</td>
                    <td>
                      {f.label(
                        `${detail.status === "applied" && (pair.status === "new" || pair.status === "replace") ? "journal.history.pairStatus" : "journal.final.status"}.${pair.status}`
                      )}
                      {pair.invoiceStatus && (
                        <small>
                          {f.label(`journal.final.invoiceStatus.${pair.invoiceStatus}`)}
                        </small>
                      )}
                      {pair.decision?.exclusionReason && (
                        <small>{pair.decision.exclusionReason}</small>
                      )}
                      {pair.decision?.complete && (
                        <small>{t("journal.history.completeConfirmed")}</small>
                      )}
                      {pair.decision?.zeroConfirmed && pair.finalQuantity === 0 && (
                        <small>{t("journal.history.zeroConfirmed")}</small>
                      )}
                      {pair.decision?.overlapConfirmed && (
                        <small>{t("journal.history.overlapConfirmed")}</small>
                      )}
                      {pair.decision?.subscriptionConfirmed && (
                        <small>{t("journal.history.subscriptionConfirmed")}</small>
                      )}
                      {pair.issues?.map((issue) => (
                        <small key={issue}>{f.label(`journal.final.issue.${issue}`)}</small>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="journalHistorySection">
        <h4>{t("journal.history.warnings")}</h4>
        {detail.warnings === null ? (
          <Unavailable t={t} />
        ) : detail.warnings.length === 0 ? (
          <p>{t("journal.history.none")}</p>
        ) : (
          <ul>
            {detail.warnings.map((warning, index) => (
              <li key={index}>
                {f.label(`journal.warning.${warning.code}`)} · {warning.sourceSheet}
                {warning.sourceRow && ` · ${t("journal.row", { row: warning.sourceRow })}`}
                {warning.sourceColumn &&
                  ` · ${t("journal.final.column", { column: warning.sourceColumn })}`}{" "}
                · {f.label(`journal.history.warning.${warning.state}`)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="journalHistorySection">
        <h4>
          {t(
            detail.status === "prepared"
              ? "journal.final.invoiceProjection"
              : "journal.history.invoiceResults"
          )}
        </h4>
        {detail.invoices === null ? (
          <Unavailable t={t} />
        ) : detail.invoices.length === 0 ? (
          <p>{t("journal.history.none")}</p>
        ) : (
          <div className="tableWrap journalTableWrap">
            <table>
              <thead>
                <tr>
                  {[
                    "attendance.student",
                    "journal.history.beforeTotal",
                    "journal.history.afterTotal",
                    "field.status",
                  ].map((key) => (
                    <th key={key}>{t(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.invoices.map((invoice, index) => (
                  <tr key={`${invoice.studentId}-${index}`}>
                    <td>{f.person(invoice.studentName, invoice.studentId)}</td>
                    <td>
                      {f.money(invoice.beforeTotalCents)}
                      <details>
                        <summary>{t("journal.final.invoiceLines")}</summary>
                        <InvoiceLines lines={invoice.beforeLines} f={f} t={t} />
                      </details>
                    </td>
                    <td>
                      {f.money(invoice.afterTotalCents)}
                      <details>
                        <summary>{t("journal.final.invoiceLines")}</summary>
                        <InvoiceLines lines={invoice.afterLines} f={f} t={t} />
                      </details>
                    </td>
                    <td>
                      {f.label(
                        `${detail.status === "applied" && ["create", "update", "remove"].includes(invoice.action) ? "journal.history.invoiceAction" : "journal.final.invoiceAction"}.${invoice.action}`
                      )}
                      {invoice.status && (
                        <small>{f.label(`journal.final.invoiceStatus.${invoice.status}`)}</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {detail.sourceType === "photo" &&
        (detail.photos ? (
          <PhotoDetails photos={detail.photos} t={t} f={f} />
        ) : (
          <section>
            <h4>{t("journal.history.photos")}</h4>
            <Unavailable t={t} />
          </section>
        ))}
    </div>
  );
}
