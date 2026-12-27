import { ActionDisclosure } from "./ActionDisclosure";
import { ControlIcon } from "./ControlIcon";
import { PaymentBreakdown } from "./PaymentBreakdown";
import { useState } from "react";
import type { EnrollmentDTO, InvoiceListItem, PaymentReceiptDTO } from "../lib/api";
import type { TranslateFn } from "../lib/i18n";
import { buildStudentActivity, type StudentActivityKind } from "../lib/studentActivity";

type Props = {
  enrollments: EnrollmentDTO[];
  invoices: InvoiceListItem[];
  payments: PaymentReceiptDTO[];
  months: string[];
  formatDate: (value: string) => string;
  formatEUR: (amount: number) => string;
  invoiceStatusLabel: (status: string) => string;
  paymentMethodLabel: (method: string) => string;
  onOpenInvoice: (id: number) => void;
  onDeletePayment?: (payment: PaymentReceiptDTO) => void;
  deletingPaymentId: string | null;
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
            className="controlChoice"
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
                  {invoice && kind === "invoice" && (
                    <span>
                      {props.months[invoice.month - 1]} {invoice.year}
                    </span>
                  )}
                  <small>{detail}</small>
                  {payment && (
                    <PaymentBreakdown
                      payment={payment}
                      formatEUR={formatEUR}
                      onOpenInvoice={props.onOpenInvoice}
                      t={t}
                    />
                  )}
                </div>
                {amount !== undefined && (
                  <strong className="studentHistoryAmount">{formatEUR(amount)}</strong>
                )}
                {payment && onDeletePayment && (
                  <ActionDisclosure
                    className="studentHistoryActions"
                    label={t("studentFinance.paymentActions", {
                      amount: formatEUR(payment.amount),
                      date,
                    })}
                  >
                    <button
                      type="button"
                      className="controlDangerMenu"
                      disabled={props.deletingPaymentId !== null}
                      onClick={() => onDeletePayment(payment)}
                    >
                      <ControlIcon name="delete" />
                      {t("studentFinance.deletePayment")}
                    </button>
                  </ActionDisclosure>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
