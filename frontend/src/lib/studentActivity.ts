import type { EnrollmentDTO, InvoiceListItem, PaymentDTO } from "./api";
import type { TranslateFn } from "./i18n";

export type StudentActivityKind = "payment" | "invoice" | "course";

type HistoryEvent = {
  kind: StudentActivityKind;
  key: string;
  when: string;
  title: string;
  detail: string;
  amount?: number;
  invoiceId?: number;
  payment?: PaymentDTO;
};

type HistoryInput = {
  enrollments: EnrollmentDTO[];
  payments: PaymentDTO[];
  invoices: InvoiceListItem[];
  invoiceStatusLabel: (status: string) => string;
  t: TranslateFn;
};

export function buildStudentActivity({
  enrollments,
  payments,
  invoices,
  invoiceStatusLabel,
  t,
}: HistoryInput): HistoryEvent[] {
  const events: HistoryEvent[] = [
    ...payments.map<HistoryEvent>((payment) => ({
      kind: "payment",
      key: `payment-${payment.id}`,
      when: payment.paidAt,
      title: t("studentFinance.historyPayment"),
      detail: payment.note,
      amount: payment.amount,
      invoiceId: payment.invoiceId,
      payment,
    })),
    ...invoices
      .filter((invoice) => invoice.eventDate)
      .map<HistoryEvent>((invoice) => ({
        kind: "invoice",
        key: `invoice-${invoice.id}`,
        when: invoice.eventDate,
        title: t("work.invoiceUpdated"),
        detail: invoiceStatusLabel(invoice.status),
        amount: invoice.total,
        invoiceId: invoice.id,
      })),
    ...enrollments
      .filter((enrollment) => enrollment.createdAt)
      .map<HistoryEvent>((enrollment) => ({
        kind: "course",
        key: `enrollment-${enrollment.id}`,
        when: enrollment.createdAt,
        title: t("work.enrolled"),
        detail: enrollment.courseName,
      })),
  ];
  return events.sort((first, second) => Date.parse(second.when) - Date.parse(first.when));
}
