import { formatOptionalMoney } from "../lib/appUi";
import { buildStudentActivity } from "../lib/studentActivity";
import { useState } from "react";
import type {
  StudentDTO,
  BalanceDTO,
  PaymentDTO,
  InvoiceListItem,
  EnrollmentDTO,
} from "../lib/api";
import type { TranslateFn, UiLocale } from "../lib/i18n";
import { StudentEnrollments } from "./StudentEnrollments";
import { PeriodPicker } from "./PeriodPicker";

type Props = {
  student: StudentDTO;
  loading: boolean;
  balance: BalanceDTO | null;
  enrollments: EnrollmentDTO[];
  invoices: InvoiceListItem[];
  payments: PaymentDTO[];
  locale: UiLocale;
  months: string[];
  t: TranslateFn;
  formatEUR: (amount: number) => string;
  payerRoleLabel: (role: string) => string;
  invoiceStatusLabel: (status: string) => string;
  paymentMethodLabel: (method: string) => string;
  billingModeLabel: (mode: string) => string;
  backLabel: string;
  onBack: () => void;
  onRetry: () => void;
  onPay: () => void;
  onEditStudent: () => void;
  onAddEnrollment: () => void;
  onToggleActive: () => void;
  onDeleteStudent?: () => void;
  onCopyRu: () => void;
  onCopyLv: () => void;
  onOpenInvoice: (id: number) => void;
  onDeletePayment?: (payment: PaymentDTO) => void;
  deletingPaymentId: number | null;
  onEndEnrollment: (enrollment: EnrollmentDTO) => void;
  onEditEnrollment: (enrollment: EnrollmentDTO) => void;
  onUpdateEnrollmentPrice: (enrollment: EnrollmentDTO, price: number) => Promise<boolean>;
  endingEnrollmentId: number | null;
};

export function StudentDetailPanel(props: Props) {
  const { student, t, formatEUR, balance } = props;
  const today = new Date();
  const current = { year: today.getFullYear(), month: today.getMonth() + 1 };
  const prevDate = new Date(current.year, current.month - 2, 1);
  const previous = { year: prevDate.getFullYear(), month: prevDate.getMonth() + 1 };
  const [period, setPeriod] = useState(current);
  const [section, setSection] = useState<"overview" | "finance" | "courses" | "history">("finance");
  const invoiceFor = (value: typeof current) =>
    props.invoices.find((i) => i.year === value.year && i.month === value.month);
  const remainingForPeriod = (value: typeof current) => {
    const invoice = invoiceFor(value);
    return invoice ? formatOptionalMoney(invoice.remaining, formatEUR) : formatEUR(0);
  };
  const invoice = invoiceFor(period);
  const activeInvoice = invoice && invoice.status !== "draft" && invoice.status !== "canceled";
  const linked = invoice ? props.payments.filter((x) => x.invoiceId === invoice.id) : [];
  const date = (value: string) =>
    new Intl.DateTimeFormat(props.locale, { timeZone: "UTC" }).format(new Date(value));
  const active = props.enrollments.filter((e) => e.isActive !== false);
  const metrics = (label: string, value: string) => (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
  const openPeriod = (value: typeof current) => {
    setPeriod(value);
    setSection("finance");
  };
  const unallocatedCredit = balance?.unallocatedCredit ?? 0;
  const events = section === "history" ? buildStudentActivity(props) : [];
  return (
    <article className="studentRecord">
      <button className="backLink" onClick={props.onBack}>
        ‹ {props.backLabel}
      </button>
      <div className="recordHeading">
        <div>
          <h1>{student.fullName}</h1>{" "}
          <span className={"statusPill " + (student.isActive ? "success" : "")}>
            {t(student.isActive ? "status.active" : "status.inactive")}
          </span>
          {active.length > 0 && (
            <p>
              {t("work.activeCourses")} ·{" "}
              <strong>{active.map((e) => e.courseName).join(" · ")}</strong>
            </p>
          )}
        </div>
        <div className="recordActions">
          <button className="btnPrimary" onClick={props.onPay}>
            {t("button.takePayment")}
          </button>
          <button onClick={props.onEditStudent}>{t("button.edit")}</button>
          {student.isActive && (
            <button disabled={!balance || props.loading} onClick={props.onAddEnrollment}>
              {t("button.addToCourse")}
            </button>
          )}
          <details className="overflowActions">
            <summary aria-label={t("work.more")}>•••</summary>
            <div>
              {balance && balance.debt > 0 && (
                <>
                  <button onClick={props.onCopyRu}>{t("button.copyRu")}</button>
                  <button onClick={props.onCopyLv}>{t("button.copyLv")}</button>
                </>
              )}
              <button onClick={props.onToggleActive}>
                {t(student.isActive ? "button.deactivate" : "button.activate")}
              </button>
              {!student.isActive && props.onDeleteStudent && (
                <button onClick={props.onDeleteStudent}>{t("button.delete")}</button>
              )}
            </div>
          </details>
        </div>
      </div>
      {props.loading ? (
        <p role="status">{t("label.loading")}</p>
      ) : !balance ? (
        <button onClick={props.onRetry}>{t("work.retry")}</button>
      ) : (
        <>
          <div className="metricStrip">
            {metrics(t("work.totalDebt"), formatEUR(balance.debt))}
            {[current, previous].map((value) => (
              <button key={value.month} onClick={() => openPeriod(value)}>
                <span>
                  {props.months[value.month - 1]} {value.year}
                </span>
                <strong>{remainingForPeriod(value)}</strong>
              </button>
            ))}
            {metrics(
              t("label.lastPayment"),
              props.payments[0] ? date(props.payments[0].paidAt) : "—"
            )}
          </div>
          <nav className="sectionTabs">
            {(["overview", "finance", "courses", "history"] as const).map((key) => (
              <button
                key={key}
                aria-current={section === key ? "page" : undefined}
                onClick={() => setSection(key)}
              >
                {t(key === "courses" ? "tabs.courses" : "work." + key)}
              </button>
            ))}
          </nav>
          {section === "finance" && (
            <section className="recordSection">
              <div className="periodLine">
                <span>{t("work.period")}</span>
                <PeriodPicker
                  {...period}
                  months={props.months}
                  t={t}
                  onChange={(year, month) => setPeriod({ year, month })}
                />
                <button onClick={() => openPeriod(current)}>{t("work.current")}</button>
                <button onClick={() => openPeriod(previous)}>{t("work.previous")}</button>
              </div>
              {unallocatedCredit > 0 && (
                <p>
                  {t("work.unallocated")} <strong>{formatEUR(unallocatedCredit)}</strong>
                </p>
              )}
              {activeInvoice && invoice && (
                <div className="metricStrip compact">
                  {metrics(t("work.invoiced"), formatEUR(invoice.total))}
                  {metrics(t("work.linked"), formatOptionalMoney(invoice.paid, formatEUR))}
                  {metrics(t("field.remaining"), formatOptionalMoney(invoice.remaining, formatEUR))}
                </div>
              )}
              {!activeInvoice && <p>{t("work.noInvoice")}</p>}
              {invoice && (
                <div className="tableWrap invoiceEntry">
                  <table>
                    <thead>
                      <tr>
                        <th>{t("work.invoice")}</th>
                        <th>{t("field.period")}</th>
                        <th>{t(invoice.status === "draft" ? "work.draft" : "field.amount")}</th>
                        <th>{t("label.paid")}</th>
                        <th>{t("field.remaining")}</th>
                        <th>{t("field.status")}</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>{invoice.number || "#" + invoice.id}</td>
                        <td>
                          {props.months[invoice.month - 1]} {invoice.year}
                        </td>
                        <td>{formatEUR(invoice.total)}</td>
                        <td>
                          {activeInvoice ? formatOptionalMoney(invoice.paid, formatEUR) : "—"}
                        </td>
                        <td>
                          {activeInvoice ? formatOptionalMoney(invoice.remaining, formatEUR) : "—"}
                        </td>
                        <td>
                          <span className={"statusPill statusPill--" + invoice.status}>
                            {props.invoiceStatusLabel(invoice.status)}
                          </span>
                        </td>
                        <td>
                          <button onClick={() => props.onOpenInvoice(invoice.id)}>
                            {t("button.open")}
                          </button>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
              {activeInvoice && (
                <>
                  <h3>{t("work.linkedPayments")}</h3>
                  {linked.length === 0 ? (
                    <p>{t("msg.noPayments")}</p>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>{t("work.paidAt")}</th>
                          <th>{t("field.method")}</th>
                          <th>{t("field.amount")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {linked.map((pay) => (
                          <tr key={pay.id}>
                            <td>{date(pay.paidAt)}</td>
                            <td>{props.paymentMethodLabel(pay.method)}</td>
                            <td>{formatEUR(pay.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              )}
              <details className="accountTotals">
                <summary>{t("work.accountTotals")}</summary>
                <div className="metricStrip compact">
                  {metrics(t("work.invoiced"), formatEUR(balance.totalInvoiced))}
                  {metrics(t("label.paid"), formatEUR(balance.totalPaid))}
                  {metrics(t("label.balance"), formatEUR(balance.balance))}
                </div>
              </details>
            </section>
          )}
          {section === "overview" && (
            <dl className="contactList">
              {[
                [t("field.phone"), student.phone],
                [t("field.email"), student.email],
                [t("field.personalCode"), student.personalCode],
                [t("work.studentType"), t(student.isMinor ? "student.minor" : "student.adult")],
                ...(student.isMinor
                  ? [
                      [t("label.payer"), student.payerName],
                      [t("field.payerRole"), props.payerRoleLabel(student.payerRole)],
                    ]
                  : []),
                [t("field.note"), student.note],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || "—"}</dd>
                </div>
              ))}
            </dl>
          )}
          {section === "courses" && <StudentEnrollments {...props} />}
          {section === "history" && (
            <div className="eventList">
              {!events.length && <p>{t("msg.studentHistoryEmpty")}</p>}
              {events.map((event) => (
                <div key={event.key}>
                  <time>{date(event.when)}</time>
                  <span>
                    <strong>{event.title}</strong>
                    <small>{event.detail}</small>
                  </span>
                  <b>{event.amount !== undefined && formatEUR(event.amount)}</b>
                  {event.invoiceId && (
                    <button onClick={() => props.onOpenInvoice(event.invoiceId!)}>
                      {t("work.invoice")} #{event.invoiceId}
                    </button>
                  )}
                  {event.payment && props.onDeletePayment && (
                    <button
                      disabled={props.deletingPaymentId === event.payment.id}
                      onClick={() => props.onDeletePayment?.(event.payment!)}
                    >
                      {t("button.delete")}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
}
