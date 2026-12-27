import { PaymentBreakdown } from "../components/PaymentBreakdown";
import type { PaymentReceiptDTO } from "../lib/api";
import type { TranslateFn } from "../lib/i18n";

export function PaymentsScreen({
  rows,
  t,
  formatEUR,
  onStudent,
  onInvoice,
}: {
  rows: PaymentReceiptDTO[] | null;
  t: TranslateFn;
  formatEUR: (amount: number) => string;
  onStudent: (id: number) => void;
  onInvoice: (id: number) => void;
}) {
  if (!rows?.length) return <p>{t(rows ? "work.none" : "label.loading")}</p>;
  return (
    <div className="tableWrap">
      <table className="paymentReceiptsTable">
        <thead>
          <tr>
            {[
              "work.paidAt",
              "attendance.student",
              "field.method",
              "field.amount",
              "field.note",
            ].map((key) => (
              <th key={key}>{t(key)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((pay) => (
            <tr key={pay.id}>
              <td data-label={t("work.paidAt")}>{pay.paidAt.slice(0, 10)}</td>
              <td>
                <button
                  type="button"
                  className="linkButton"
                  onClick={() => onStudent(pay.studentId)}
                >
                  {pay.studentName}
                </button>
              </td>
              <td data-label={t("field.method")}>{t("payment." + pay.method)}</td>
              <td className="paymentReceiptAmount">
                <strong>{formatEUR(pay.amount)}</strong>
                <PaymentBreakdown
                  payment={pay}
                  formatEUR={formatEUR}
                  onOpenInvoice={onInvoice}
                  t={t}
                />
              </td>
              <td
                className="paymentReceiptNote"
                data-label={pay.note ? t("field.note") : undefined}
              >
                {pay.note || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
