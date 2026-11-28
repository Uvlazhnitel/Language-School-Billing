import { formatOptionalMoney } from "../lib/appUi";
import { useTableSort } from "../hooks/useTableSort";
import { SortableHeader, TableSortTools } from "../components/SortableHeader";
import { debtorSortColumns } from "../lib/tableSortColumns";
import type { DebtorDTO } from "../lib/payments";
import type { InvoiceListItem } from "../lib/api";
import { filterDebtorsByActivity, type DebtorActivityFilter } from "../lib/debtorFilters";
import { EmptyState } from "../components/EmptyState";
import type { TranslateFn } from "../lib/i18n";

type DebtorsScreenProps = {
  loading: boolean;
  debtors: DebtorDTO[];
  periodInvoices: InvoiceListItem[] | null;
  onInvoice: (id: number) => void;
  formatEUR: (value: number) => string;
  onRefresh: () => void;
  onOpenStudent: (studentId: number) => void | Promise<void>;
  onOpenPaymentForDebtor: (debtor: DebtorDTO) => void;
  onOpenDebtDetails: (debtor: DebtorDTO) => void;
  onCopyDebtForDebtorRu: (debtor: DebtorDTO) => void | Promise<void>;
  onCopyDebtForDebtorLv: (debtor: DebtorDTO) => void | Promise<void>;
  t: TranslateFn;
  activityFilter: DebtorActivityFilter;
  onActivityFilterChange: (filter: DebtorActivityFilter) => void;
};

export function DebtorsScreen({
  loading,
  debtors,
  periodInvoices,
  onInvoice,
  formatEUR,
  onRefresh,
  onOpenStudent,
  onOpenPaymentForDebtor,
  onOpenDebtDetails,
  onCopyDebtForDebtorRu,
  onCopyDebtForDebtorLv,
  t,
  activityFilter,
  onActivityFilterChange,
}: DebtorsScreenProps) {
  const sorting = useTableSort<DebtorDTO>("debtors", debtorSortColumns(t), {
    key: "debt",
    direction: "desc",
  });
  const visibleDebtors = filterDebtorsByActivity(debtors, activityFilter);
  const byStudent = new Map(periodInvoices?.map((i) => [i.studentId, i]));
  return (
    <>
      <div className="sectionBanner">
        <div className="sectionBannerActions">
          <label className="debtorActivityFilter">
            <span>{t("filter.debtorActivity")}</span>
            <select
              value={activityFilter}
              onChange={(event) =>
                onActivityFilterChange(event.target.value as DebtorActivityFilter)
              }
            >
              <option value="all">{t("filter.studentStatusAll")}</option>
              <option value="active">{t("filter.studentStatusActive")}</option>
              <option value="inactive">{t("filter.studentStatusInactive")}</option>
            </select>
          </label>
          <button className="workspaceActionButton" onClick={onRefresh}>
            {t("button.refresh")}
          </button>
        </div>
      </div>

      <TableSortTools sorting={sorting} t={t} />
      {loading ? (
        <div>{t("label.loading")}</div>
      ) : debtors.length === 0 ? (
        <div className="empty">{t("msg.noDebtors")}</div>
      ) : visibleDebtors.length === 0 ? (
        <EmptyState
          title={t("msg.noDebtorsFiltered")}
          description={t("msg.noDebtorsFilteredDescription")}
          actionLabel={t("button.clearFilters")}
          onAction={() => onActivityFilterChange("all")}
        />
      ) : (
        <table>
          <thead>
            <tr>
              <SortableHeader sorting={sorting} column="student" t={t} align="left" />
              <SortableHeader sorting={sorting} column="debt" t={t} align="right" />
              <th>{t("work.periodDebt")}</th>
              <SortableHeader sorting={sorting} column="total" t={t} align="right" />
              <SortableHeader sorting={sorting} column="paid" t={t} align="right" />
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorting
              .rows(visibleDebtors, (row) => row.studentId)
              .map((debtor) => (
                <tr key={debtor.studentId}>
                  <td>
                    <div className="debtorIdentity">
                      <button
                        className="linkButton"
                        onClick={() => void onOpenStudent(debtor.studentId)}
                      >
                        {debtor.studentName}
                      </button>
                      <span className={`statusPill ${debtor.isActive ? "success" : "warning"}`}>
                        {t(debtor.isActive ? "status.active" : "status.inactive")}
                      </span>
                    </div>
                  </td>
                  <td style={{ textAlign: "right", fontWeight: "bold" }}>
                    {formatEUR(debtor.debt)}
                  </td>
                  <td>
                    {byStudent.has(debtor.studentId) ? (
                      <button
                        className="linkButton"
                        onClick={() => onInvoice(byStudent.get(debtor.studentId)!.id)}
                      >
                        {formatOptionalMoney(byStudent.get(debtor.studentId)!.remaining, formatEUR)}
                      </button>
                    ) : periodInvoices ? (
                      formatEUR(0)
                    ) : (
                      "—"
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>{formatEUR(debtor.totalInvoiced)}</td>
                  <td style={{ textAlign: "right" }}>{formatEUR(debtor.totalPaid)}</td>
                  <td>
                    <div className="invoiceRowActions">
                      <button
                        className="workspaceActionButton workspaceActionButtonPrimary invoicePrimaryAction"
                        onClick={() => onOpenPaymentForDebtor(debtor)}
                      >
                        {t("button.takePayment")}
                      </button>
                      <button
                        className="workspaceActionButton"
                        onClick={() => onOpenDebtDetails(debtor)}
                      >
                        {t("modal.debtBreakdown")}
                      </button>
                      <details className="overflowActions">
                        <summary aria-label={t("work.more")}>•••</summary>
                        <div>
                          <button
                            className="secondaryActionButton"
                            onClick={() => void onCopyDebtForDebtorRu(debtor)}
                          >
                            {t("button.copyRu")}
                          </button>
                          <button
                            className="secondaryActionButton"
                            onClick={() => void onCopyDebtForDebtorLv(debtor)}
                          >
                            {t("button.copyLv")}
                          </button>
                        </div>
                      </details>
                    </div>
                  </td>
                </tr>
              ))}
          </tbody>
          <tfoot>
            <tr>
              <td style={{ fontWeight: "bold" }}>{t("field.debtEur")}:</td>
              <td style={{ textAlign: "right", fontWeight: "bold" }}>
                {formatEUR(visibleDebtors.reduce((sum, debtor) => sum + debtor.debt, 0))}
              </td>
              <td colSpan={4}></td>
            </tr>
          </tfoot>
        </table>
      )}
    </>
  );
}
