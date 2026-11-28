import { useState } from "react";
import type { EnrollmentDTO, InvoiceListItem, PaymentDTO } from "../lib/api";
import type { TranslateFn } from "../lib/i18n";
import { buildStudentActivity, type StudentActivityKind } from "../lib/studentActivity";

type Props = {
  enrollments: EnrollmentDTO[];
  invoices: InvoiceListItem[];
  payments: PaymentDTO[];
  months: string[];
  formatDate: (value: string) => string;
  formatEUR: (amount: number) => string;
  invoiceStatusLabel: (status: string) => string;
  paymentMethodLabel: (method: string) => string;
  onOpenInvoice: (id: number) => void;
  onDeletePayment?: (payment: PaymentDTO) => void;
  deletingPaymentId: number | null;
  t: TranslateFn;
};

const filters = [
  ["all", "work.all"],
  ["payment", "work.payments"],
  ["invoice", "tabs.invoice"],
  ["course", "tabs.courses"],
] as const;

export function StudentHistory(props: Props) {
  const [filter, setFilter] = useState<StudentActivityKind | "all">("all");
  const { t, formatDate, formatEUR, onDeletePayment } = props;
  const invoices = new Map(props.invoices.map((invoice) => [invoice.id, invoice]));
  const events = buildStudentActivity(props);
  const visibleEvents = filter === "all" ? events : events.filter((event) => event.kind === filter);

  return (
    <section>
      <div className="studentHistoryFilters" role="group" aria-label={t("work.history")}>
        {filters.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {visibleEvents.length === 0 ? (
        <p role="status">
          {t(events.length === 0 ? "msg.studentHistoryEmpty" : "studentFinance.historyFilterEmpty")}
        </p>
      ) : (
        <ol className="studentHistoryList">
          {visibleEvents.map(({ key, when, title, detail, invoiceId, payment, amount, kind }) => {
            const invoice = invoiceId === undefined ? undefined : invoices.get(invoiceId);
            const invoiceLink = invoiceId !== undefined && (
              <button className="linkButton" onClick={() => props.onOpenInvoice(invoiceId)}>
                {t("work.invoice")} {invoice?.number || "#" + invoiceId}
              </button>
            );
            const date = formatDate(when);
            return (
              <li key={key}>
                <time dateTime={when}>{date}</time>
                <div className="studentHistoryEvent">
                  {kind === "invoice" ? invoiceLink : <strong>{title}</strong>}
                  {payment && <span>{props.paymentMethodLabel(payment.method)}</span>}
                  {payment && invoiceLink}
                  {invoice && kind === "invoice" && (
                    <span>
                      {props.months[invoice.month - 1]} {invoice.year}
                    </span>
                  )}
                  <small>{detail}</small>
                </div>
                {amount !== undefined && (
                  <strong className="studentHistoryAmount">{formatEUR(amount)}</strong>
                )}
                {payment && onDeletePayment && (
                  <details
                    className="overflowActions studentHistoryActions"
                    onBlur={(event) => {
                      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
                        event.currentTarget.open = false;
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Escape" || !event.currentTarget.open) return;
                      event.preventDefault();
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector("summary")?.focus();
                    }}
                  >
                    <summary
                      aria-label={t("studentFinance.paymentActions", {
                        amount: formatEUR(payment.amount),
                        date,
                      })}
                    >
                      •••
                    </summary>
                    <div>
                      <button
                        type="button"
                        disabled={props.deletingPaymentId !== null}
                        onClick={(event) => {
                          const menu = event.currentTarget.closest("details");
                          if (menu) menu.open = false;
                          menu?.querySelector("summary")?.focus();
                          onDeletePayment(payment);
                        }}
                      >
                        {t("studentFinance.deletePayment")}
                      </button>
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
