import type { MonthOverviewDTO } from "../lib/dashboard";
import type { PaymentReceiptDTO } from "../lib/api";
import type { DebtorDTO } from "../lib/payments";
import type { TranslateFn } from "../lib/i18n";

type Props = {
  locale?: string;
  overview: MonthOverviewDTO | null;
  loading: boolean;
  recentPayments: PaymentReceiptDTO[];
  debtors: DebtorDTO[];
  formatEUR: (amount: number) => string;
  paymentMethodLabel: (method: string) => string;
  t: TranslateFn;
  onOpenInvoices: () => void;
  onOpenPayments: () => void;
  onOpenDebtors: () => void;
  onOpenStudents: () => void;
  onOpenStudent: (id: number) => void;
};
export function DashboardOverview(props: Props) {
  const { overview, t, formatEUR } = props;
  if (props.loading || !overview)
    return <p role="status">{t(props.loading ? "msg.dashboardLoading" : "msg.dashboardError")}</p>;
  return (
    <div className="overviewPage">
      <div className="metricStrip">
        {[
          {
            label: "work.issued",
            value: formatEUR(overview.totalIssued),
            open: props.onOpenInvoices,
          },
          {
            label: "work.received",
            value: formatEUR(overview.paymentsMonthTotal),
            open: props.onOpenPayments,
          },
          {
            label: "work.remaining",
            value: formatEUR(overview.monthDebtTotal),
            open: props.onOpenDebtors,
          },
          {
            label: "work.activeStudents",
            value: overview.activeStudents,
            open: props.onOpenStudents,
          },
        ].map((m) => (
          <button key={m.label} onClick={m.open}>
            <span>{t(m.label)}</span>
            <strong>{m.value}</strong>
          </button>
        ))}
      </div>
      <div className="overviewColumns">
        <section>
          <h2>{t("work.recent")}</h2>
          {props.recentPayments.length === 0 && <p>{t("msg.noPayments")}</p>}
          {props.recentPayments.slice(0, 5).map((pay) => (
            <div className="overviewRow" key={pay.id}>
              <button className="linkButton" onClick={() => props.onOpenStudent(pay.studentId)}>
                {pay.studentName}
              </button>
              <small>
                {new Date(pay.paidAt).toLocaleDateString(props.locale, { timeZone: "UTC" })} ·{" "}
                {props.paymentMethodLabel(pay.method)}
              </small>
              <strong>{formatEUR(pay.amount)}</strong>
            </div>
          ))}
        </section>
        <section>
          <h2>{t("work.debtors")}</h2>
          {props.debtors.length === 0 && <p>{t("msg.noDebtors")}</p>}
          {props.debtors.slice(0, 5).map((d) => (
            <div className="overviewRow" key={d.studentId}>
              <button className="linkButton" onClick={() => props.onOpenStudent(d.studentId)}>
                {d.studentName}
              </button>
              <strong>{formatEUR(d.debt)}</strong>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
