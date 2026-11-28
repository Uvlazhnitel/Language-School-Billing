import type { RecentPaymentDTO } from "../lib/dashboard";
import type { TranslateFn } from "../lib/i18n";

export function PaymentsScreen({
  rows,
  t,
  formatEUR,
  onStudent,
  onInvoice,
}: {
  rows: RecentPaymentDTO[] | null;
  t: TranslateFn;
  formatEUR: (amount: number) => string;
  onStudent: (id: number) => void;
  onInvoice: (id: number) => void;
}) {
  if (!rows?.length) return <p>{t(rows ? "work.none" : "label.loading")}</p>;
  return (
    <div className="tableWrap">
      <table>
        <thead>
          <tr>
            {[
              "work.paidAt",
              "attendance.student",
              "field.method",
              "work.invoice",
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
              <td>{pay.paidAt.slice(0, 10)}</td>
              <td>
                <button className="linkButton" onClick={() => onStudent(pay.studentId)}>
                  {pay.studentName}
                </button>
              </td>
              <td>{t("payment." + pay.method)}</td>
              <td>
                {pay.invoiceId ? (
                  <button className="linkButton" onClick={() => onInvoice(pay.invoiceId!)}>
                    #{pay.invoiceId}
                  </button>
                ) : (
                  t("work.unallocated")
                )}
              </td>
              <td>{formatEUR(pay.amount)}</td>
              <td>{pay.note || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
