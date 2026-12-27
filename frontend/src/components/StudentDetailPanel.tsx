import { ActionDisclosure } from "./ActionDisclosure";
import { ControlIcon } from "./ControlIcon";
import { formatOptionalMoney } from "../lib/appUi";
import {
  addCalendarMonths,
  currentCalendarMonth,
  sameCalendarMonth,
  type CalendarMonth,
} from "../lib/calendarDate";
import { useState } from "react";
import type {
  StudentDTO,
  BalanceDTO,
  PaymentReceiptDTO,
  InvoiceListItem,
  EnrollmentDTO,
} from "../lib/api";
import type { TranslateFn, UiLocale } from "../lib/i18n";
import { StudentEnrollments } from "./StudentEnrollments";
import { StudentInvoiceSection } from "./StudentInvoiceSection";
import { StudentHistory } from "./StudentHistory";

type Props = {
  student: StudentDTO;
  loading: boolean;
  balance: BalanceDTO | null;
  enrollments: EnrollmentDTO[];
  invoices: InvoiceListItem[];
  payments: PaymentReceiptDTO[];
  locale: UiLocale;
  months: string[];
  period: CalendarMonth;
  onPeriodChange: (period: CalendarMonth) => void;
  openingPayment: boolean;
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
  onPayInvoice: (id: number) => void;
  onEditStudent: () => void;
  onAddEnrollment: () => void;
  onToggleActive: () => void;
  onDeleteStudent?: () => void;
  onCopyRu: () => void;
  onCopyLv: () => void;
  onOpenInvoice: (id: number) => void;
  onDeletePayment?: (payment: PaymentReceiptDTO) => void;
  deletingPaymentId: string | null;
  onEndEnrollment: (enrollment: EnrollmentDTO) => void;
  onEditEnrollment: (enrollment: EnrollmentDTO) => void;
  onUpdateEnrollmentPrice: (enrollment: EnrollmentDTO, price: number) => Promise<boolean>;
  endingEnrollmentId: number | null;
};

export function StudentDetailPanel(props: Props) {
  const { student, t, formatEUR, balance, period, onPeriodChange } = props;
  const current = currentCalendarMonth();
  const previous = addCalendarMonths(current, -1);
  const [section, setSection] = useState<"overview" | "finance" | "courses" | "history">("finance");
  const invoiceFor = (value: CalendarMonth) =>
    props.invoices.find((invoice) => sameCalendarMonth(invoice, value));
  const displayDate = new Intl.DateTimeFormat(props.locale, { timeZone: "UTC" });
  const formatDate = (value: string) => displayDate.format(new Date(value));
  const active = props.enrollments.filter((e) => e.isActive !== false);
  const metrics = (label: string, value: string) => (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
  const openPeriod = (value: CalendarMonth) => {
    onPeriodChange(value);
    setSection("finance");
  };
  return (
    <article className="studentRecord">
      <button className="backLink" onClick={props.onBack}>
        <ControlIcon name="back" />
        {props.backLabel}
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
          <button disabled={props.openingPayment} onClick={props.onPay}>
            {t("studentFinance.payGeneral")}
          </button>
          <button onClick={props.onEditStudent}>{t("button.edit")}</button>
          {student.isActive && (
            <button disabled={!balance || props.loading} onClick={props.onAddEnrollment}>
              {t("button.addToCourse")}
            </button>
          )}
          <ActionDisclosure label={t("work.more")}>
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
              <button className="controlDangerMenu" onClick={props.onDeleteStudent}>
                <ControlIcon name="delete" />
                {t("button.delete")}
              </button>
            )}
          </ActionDisclosure>
        </div>
      </div>
      {props.loading ? (
        <p role="status">{t("label.loading")}</p>
      ) : !balance ? (
        <button onClick={props.onRetry}>{t("work.retry")}</button>
      ) : (
        <>
          <div className="metricStrip">
            <div
              className="studentRecordBalance"
              data-balance-sign={
                balance.balance < 0 ? "negative" : balance.balance > 0 ? "positive" : "zero"
              }
            >
              <span>{t("label.balance")}</span>
              <strong>{formatEUR(balance.balance)}</strong>
            </div>
            {metrics(t("work.totalDebt"), formatEUR(balance.debt))}
            {[current, previous].map((value) => {
              const invoice = invoiceFor(value);
              const status = !invoice
                ? t("studentFinance.noInvoice")
                : invoice.status === "draft" || invoice.status === "canceled"
                  ? props.invoiceStatusLabel(invoice.status)
                  : undefined;
              return (
                <button
                  className="studentPeriodShortcut"
                  key={value.month}
                  aria-pressed={section === "finance" && sameCalendarMonth(period, value)}
                  onClick={() => openPeriod(value)}
                >
                  <span>
                    {props.months[value.month - 1]} {value.year}
                  </span>
                  {status ? (
                    <span className="studentPeriodStatus">{status}</span>
                  ) : (
                    <strong>{formatOptionalMoney(invoice?.remaining, formatEUR)}</strong>
                  )}
                </button>
              );
            })}
            {metrics(
              t("label.lastPayment"),
              props.payments[0] ? formatDate(props.payments[0].paidAt) : "—"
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
            <StudentInvoiceSection
              {...props}
              invoice={invoiceFor(period)}
              balance={balance}
              onChange={onPeriodChange}
              formatDate={formatDate}
            />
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
          {section === "history" && <StudentHistory {...props} formatDate={formatDate} />}
        </>
      )}
    </article>
  );
}
