import { ControlIcon } from "./ControlIcon";
import { AsyncButtonLabel } from "./AsyncButtonLabel";
import { useRef, useState, type KeyboardEvent } from "react";
import type { BalanceDTO, InvoiceListItem, PaymentReceiptDTO } from "../lib/api";
import { formatOptionalMoney } from "../lib/appUi";
import { addCalendarMonths, sameCalendarMonth, type CalendarMonth } from "../lib/calendarDate";
import type { TranslateFn } from "../lib/i18n";
import { canPayInvoice } from "../lib/invoiceUi";

type MonthNavigationProps = {
  period: CalendarMonth;
  invoices: InvoiceListItem[];
  months: string[];
  onChange: (period: CalendarMonth) => void;
  t: TranslateFn;
};

function StudentMonthNavigation({ period, invoices, months, onChange, t }: MonthNavigationProps) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [draftMonth, setDraftMonth] = useState(period.month);
  const [draftYear, setDraftYear] = useState(String(period.year));
  const older = addCalendarMonths(period, -1);
  const newer = addCalendarMonths(period, 1);
  const sortedInvoices = [...invoices].sort(
    (first, second) => second.year - first.year || second.month - first.month
  );

  function closePicker(restoreFocus: boolean) {
    if (disclosure.current) disclosure.current.open = false;
    if (restoreFocus) summary.current?.focus();
  }

  function selectMonth(value: CalendarMonth) {
    onChange({ year: value.year, month: value.month });
    closePicker(true);
  }

  function handleEscape(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.preventDefault();
    closePicker(true);
  }

  return (
    <div className="studentMonthNavigation" role="group" aria-label={t("work.period")}>
      <button
        type="button"
        aria-label={t("work.previous")}
        disabled={sameCalendarMonth(older, period)}
        onClick={() => {
          closePicker(false);
          onChange(older);
        }}
      >
        <ControlIcon name="back" />
      </button>
      <details
        ref={disclosure}
        onKeyDown={handleEscape}
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
            closePicker(false);
        }}
      >
        <summary
          ref={summary}
          onClick={() => {
            setDraftMonth(period.month);
            setDraftYear(String(period.year));
          }}
        >
          {months[period.month - 1]} {period.year}
          <ControlIcon name="down" />
        </summary>
        <div className="studentMonthOptions">
          {sortedInvoices.length > 0 && (
            <>
              <p>{t("studentFinance.invoiceMonths")}</p>
              <ul>
                {sortedInvoices.map((invoice) => (
                  <li key={invoice.id}>
                    <button
                      type="button"
                      aria-current={sameCalendarMonth(invoice, period) ? "date" : undefined}
                      onClick={() => selectMonth(invoice)}
                    >
                      {months[invoice.month - 1]} {invoice.year}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              selectMonth({ year: Number(draftYear), month: draftMonth });
            }}
          >
            <div className="periodPicker">
              <select
                aria-label={t("field.month")}
                value={draftMonth}
                onChange={(event) => setDraftMonth(Number(event.target.value))}
              >
                {months.map((label, index) => (
                  <option key={label} value={index + 1}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                aria-label={t("field.year")}
                type="number"
                inputMode="numeric"
                min="1"
                max="9999"
                step="1"
                required
                value={draftYear}
                onChange={(event) => setDraftYear(event.target.value)}
              />
            </div>
            <button type="submit">{t("studentFinance.applyPeriod")}</button>
          </form>
        </div>
      </details>
      <button
        type="button"
        aria-label={t("studentFinance.nextMonth")}
        disabled={sameCalendarMonth(newer, period)}
        onClick={() => {
          closePicker(false);
          onChange(newer);
        }}
      >
        <ControlIcon name="disclosure" />
      </button>
    </div>
  );
}

type StudentInvoiceSectionProps = MonthNavigationProps & {
  invoice: InvoiceListItem | undefined;
  balance: BalanceDTO;
  payments: PaymentReceiptDTO[];
  openingPayment: boolean;
  formatEUR: (amount: number) => string;
  formatDate: (value: string) => string;
  invoiceStatusLabel: (status: string) => string;
  paymentMethodLabel: (method: string) => string;
  onOpenInvoice: (id: number) => void;
  onPayInvoice: (id: number) => void;
};

export function StudentInvoiceSection({
  invoice,
  balance,
  payments,
  openingPayment,
  formatEUR,
  formatDate,
  invoiceStatusLabel,
  paymentMethodLabel,
  onOpenInvoice,
  onPayInvoice,
  ...navigation
}: StudentInvoiceSectionProps) {
  const { t } = navigation;
  const issued = invoice && invoice.status !== "draft" && invoice.status !== "canceled";
  const payable = invoice && canPayInvoice(invoice.status, invoice.remaining);
  const partiallyPaid = payable && (invoice.paid ?? 0) > 0;
  const linkedPayments = invoice
    ? payments.flatMap((payment) => {
        const allocation = payment.allocations.find((item) => item.invoiceId === invoice.id);
        return allocation ? [{ payment, amount: allocation.amount }] : [];
      })
    : [];
  const unallocatedCredit = balance.unallocatedCredit ?? 0;

  return (
    <section className="recordSection">
      <StudentMonthNavigation {...navigation} />
      {unallocatedCredit > 0 && (
        <p className="studentAdvance">
          {t("work.unallocated")} <strong>{formatEUR(unallocatedCredit)}</strong>
        </p>
      )}
      {invoice ? (
        <div className="studentInvoiceCard">
          <header className="studentInvoiceHeading">
            <h2>
              {t("work.invoice")} {invoice.number || "#" + invoice.id}
            </h2>
            <span
              className={"statusPill statusPill--" + (partiallyPaid ? "partial" : invoice.status)}
            >
              {partiallyPaid
                ? t("studentFinance.partiallyPaid")
                : invoiceStatusLabel(invoice.status)}
            </span>
          </header>
          <dl className="studentInvoiceAmounts">
            <div>
              <dt>
                {t(
                  issued
                    ? "work.invoiced"
                    : invoice.status === "draft"
                      ? "work.draft"
                      : "field.amount"
                )}
              </dt>
              <dd>{formatEUR(invoice.total)}</dd>
            </div>
            {issued && (
              <>
                <div>
                  <dt>{t("label.paid")}</dt>
                  <dd>{formatOptionalMoney(invoice.paid, formatEUR)}</dd>
                </div>
                <div className={payable ? "studentInvoiceDue" : undefined}>
                  <dt>{t("field.remaining")}</dt>
                  <dd>{formatOptionalMoney(invoice.remaining, formatEUR)}</dd>
                </div>
              </>
            )}
          </dl>
          <div className="studentInvoiceActions">
            {payable && (
              <button
                className="btnPrimary"
                disabled={openingPayment}
                aria-busy={openingPayment}
                onClick={() => onPayInvoice(invoice.id)}
              >
                <AsyncButtonLabel
                  busy={openingPayment}
                  label={t("studentFinance.payInvoice")}
                  busyLabel={t("label.loading")}
                />
              </button>
            )}
            <button disabled={openingPayment} onClick={() => onOpenInvoice(invoice.id)}>
              {t("studentFinance.invoiceDetails")}
            </button>
          </div>
        </div>
      ) : (
        <p className="studentInvoiceEmpty">{t("work.noInvoice")}</p>
      )}
      {issued && (
        <section className="studentInvoicePayments">
          <h3>{t("work.linkedPayments")}</h3>
          {linkedPayments.length > 0 ? (
            <ul>
              {linkedPayments.map(({ payment, amount }) => (
                <li key={payment.id}>
                  <time dateTime={payment.paidAt}>{formatDate(payment.paidAt)}</time>
                  <span>{paymentMethodLabel(payment.method)}</span>
                  <div className="invoiceReceiptAmount">
                    <strong>{formatEUR(amount)}</strong>
                    {amount !== payment.amount && (
                      <small>{t("paymentReceipt.fromTotal", { amount: formatEUR(payment.amount) })}</small>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("msg.noPayments")}</p>
          )}
        </section>
      )}
      <details className="accountTotals">
        <summary>
          <ControlIcon name="disclosure" className="controlDisclosureIcon" />
          {t("work.accountTotals")}
        </summary>
        <dl className="studentInvoiceAmounts">
          <div>
            <dt>{t("work.invoiced")}</dt>
            <dd>{formatEUR(balance.totalInvoiced)}</dd>
          </div>
          <div>
            <dt>{t("label.paid")}</dt>
            <dd>{formatEUR(balance.totalPaid)}</dd>
          </div>
        </dl>
      </details>
    </section>
  );
}
