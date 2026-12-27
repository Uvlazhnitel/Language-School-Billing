import { useEffect, useRef, useState } from "react";
import { TranslateFn } from "../lib/i18n";
import { StudentDTO } from "../lib/students";
import { EmptyState } from "./EmptyState";
import { FilterToolbar } from "./FilterToolbar";
import type {
  StudentAgeFilter,
  StudentBalanceFilter,
  StudentDebtFilter,
  StudentSortOption,
  StudentStatusFilter,
} from "../lib/studentListControls";
import {
  hasActiveAdvancedStudentFilters,
  isStudentQuickFilterActive,
  studentQuickFilterDefaults,
  toggleStudentQuickFilter,
  type StudentQuickFilterKey,
} from "../lib/studentQuickFilters";

type StudentWorkspaceProps = {
  students: StudentDTO[];
  loading: boolean;
  query: string;
  statusFilter: StudentStatusFilter;
  debtFilter: StudentDebtFilter;
  balanceFilter: StudentBalanceFilter;
  ageFilter: StudentAgeFilter;
  sortOption: StudentSortOption;
  hasActiveStudentFilters: boolean;
  coursesByStudent: Map<number, string[]>;
  t: TranslateFn;
  onQueryChange: (value: string) => void;
  onStatusFilterChange: (value: StudentStatusFilter) => void;
  onDebtFilterChange: (value: StudentDebtFilter) => void;
  onBalanceFilterChange: (value: StudentBalanceFilter) => void;
  onAgeFilterChange: (value: StudentAgeFilter) => void;
  onSortOptionChange: (value: StudentSortOption) => void;
  onResetStudentFilters: () => void;
  onAddStudent: () => void;
  onSelectStudent: (student: StudentDTO) => void;
  onPay: (student: StudentDTO) => void;
  formatEUR: (value: number) => string;
};

export function StudentWorkspace({
  students,
  loading,
  query,
  statusFilter,
  debtFilter,
  balanceFilter,
  ageFilter,
  sortOption,
  hasActiveStudentFilters,
  coursesByStudent,
  t,
  onQueryChange,
  onStatusFilterChange,
  onDebtFilterChange,
  onBalanceFilterChange,
  onAgeFilterChange,
  onSortOptionChange,
  onResetStudentFilters,
  onAddStudent,
  onSelectStudent,
  onPay,
  formatEUR,
}: StudentWorkspaceProps) {
  const controls = {
    statusFilter,
    debtFilter,
    balanceFilter,
    ageFilter,
    sortOption,
  };
  const advancedFiltersActive = hasActiveAdvancedStudentFilters(controls);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(advancedFiltersActive);
  const previousAdvancedFiltersActive = useRef(advancedFiltersActive);

  useEffect(() => {
    if (!previousAdvancedFiltersActive.current && advancedFiltersActive) {
      setAdvancedFiltersOpen(true);
    }
    previousAdvancedFiltersActive.current = advancedFiltersActive;
  }, [advancedFiltersActive]);

  useEffect(() => {
    if (
      statusFilter === studentQuickFilterDefaults.statusFilter &&
      debtFilter === studentQuickFilterDefaults.debtFilter &&
      balanceFilter === studentQuickFilterDefaults.balanceFilter &&
      ageFilter === studentQuickFilterDefaults.ageFilter &&
      sortOption === studentQuickFilterDefaults.sortOption
    ) {
      setAdvancedFiltersOpen(false);
    }
  }, [ageFilter, balanceFilter, debtFilter, sortOption, statusFilter]);

  const handleQuickFilterToggle = (key: StudentQuickFilterKey) => {
    const nextControls = toggleStudentQuickFilter(key, controls);
    if (nextControls.statusFilter !== statusFilter) {
      onStatusFilterChange(nextControls.statusFilter);
    }
    if (nextControls.debtFilter !== debtFilter) {
      onDebtFilterChange(nextControls.debtFilter);
    }
    if (nextControls.sortOption !== sortOption) {
      onSortOptionChange(nextControls.sortOption);
    }
  };

  return (
    <div className="studentDirectory">
      <div>
        <FilterToolbar
          primaryAction={<button onClick={onAddStudent}>{t("button.addStudent")}</button>}
          search={
            <input
              className="searchField"
              placeholder={t("msg.searchPlaceholderStudent")}
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
            />
          }
          quickFilters={
            <div className="quickFilterChips">
              {(
                [
                  ["all", t("work.all")],
                  ["active", t("chip.studentActive")],
                  ["debt", t("chip.studentDebt")],
                ] as Array<[StudentQuickFilterKey, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`quickFilterChip ${
                    isStudentQuickFilterActive(key, controls) ? "active" : ""
                  }`}
                  aria-pressed={isStudentQuickFilterActive(key, controls)}
                  onClick={() => handleQuickFilterToggle(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          }
          advancedFilters={
            <div className="studentAdvancedFilters">
              <select
                value={statusFilter}
                onChange={(e) => onStatusFilterChange(e.target.value as StudentStatusFilter)}
              >
                <option value="active">{t("filter.studentStatusActive")}</option>
                <option value="inactive">{t("filter.studentStatusInactive")}</option>
                <option value="all">{t("filter.studentStatusAll")}</option>
              </select>
              <select
                value={debtFilter}
                onChange={(e) => onDebtFilterChange(e.target.value as StudentDebtFilter)}
              >
                <option value="all">{t("filter.studentDebtAll")}</option>
                <option value="debt_only">{t("filter.studentDebtOnly")}</option>
                <option value="no_debt">{t("filter.studentDebtNone")}</option>
              </select>
              <select
                value={balanceFilter}
                onChange={(e) => onBalanceFilterChange(e.target.value as StudentBalanceFilter)}
              >
                <option value="all">{t("filter.studentBalanceAll")}</option>
                <option value="credit_only">{t("filter.studentBalanceCreditOnly")}</option>
                <option value="zero_or_debt">{t("filter.studentBalanceZeroOrDebt")}</option>
              </select>
              <select
                value={ageFilter}
                onChange={(e) => onAgeFilterChange(e.target.value as StudentAgeFilter)}
              >
                <option value="all">{t("filter.studentAgeAll")}</option>
                <option value="minors_only">{t("filter.studentAgeMinorsOnly")}</option>
                <option value="adults_only">{t("filter.studentAgeAdultsOnly")}</option>
              </select>
              <select
                value={sortOption}
                onChange={(e) => onSortOptionChange(e.target.value as StudentSortOption)}
              >
                <option value="name_asc">{t("filter.studentSortNameAsc")}</option>
                <option value="name_desc">{t("filter.studentSortNameDesc")}</option>
                <option value="created_desc">{t("filter.studentSortCreatedDesc")}</option>
                <option value="created_asc">{t("filter.studentSortCreatedAsc")}</option>
                <option value="debt_desc">{t("filter.studentSortDebtDesc")}</option>
                <option value="balance_desc">{t("filter.studentSortBalanceDesc")}</option>
              </select>
            </div>
          }
          advancedFiltersOpen={advancedFiltersOpen}
          onToggleAdvancedFilters={() => setAdvancedFiltersOpen((value) => !value)}
          advancedFiltersLabel={t("button.filters")}
          hasActiveAdvancedFilters={advancedFiltersActive}
          hasActiveFilters={hasActiveStudentFilters}
          onClearFilters={onResetStudentFilters}
          clearLabel={t("button.clearFilters")}
        />

        {loading ? (
          <div className="empty">{t("label.loading")}</div>
        ) : students.length === 0 ? (
          query.trim() || hasActiveStudentFilters ? (
            <EmptyState
              compact
              title={t("msg.noStudentsSearchTitle")}
              description={t("msg.noStudentsSearchDescription")}
              actionLabel={
                hasActiveStudentFilters ? t("button.clearFilters") : t("button.clearSearch")
              }
              onAction={hasActiveStudentFilters ? onResetStudentFilters : () => onQueryChange("")}
            />
          ) : (
            <EmptyState
              compact
              title={t("msg.noStudentsTitle")}
              description={t("msg.noStudentsDescription")}
              actionLabel={t("button.addStudent")}
              onAction={onAddStudent}
            />
          )
        ) : (
          <div className="tableWrap">
            <table className="directoryTable">
              <thead>
                <tr>
                  <th>{t("attendance.student")}</th>
                  <th>{t("tabs.courses")}</th>
                  <th>{t("field.status")}</th>
                  <th>{t("work.totalDebt")}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {students.map((student) => (
                  <tr key={student.id}>
                    <td>
                      <button className="linkButton" onClick={() => onSelectStudent(student)}>
                        {student.fullName}
                      </button>
                    </td>
                    <td>{coursesByStudent.get(student.id)?.join(" · ") || "—"}</td>
                    <td>
                      <span className={"statusPill " + (student.isActive ? "success" : "")}>
                        {t(student.isActive ? "status.active" : "status.inactive")}
                      </span>
                    </td>
                    <td>{formatEUR(student.debt)}</td>
                    <td>
                      <button onClick={() => onPay(student)}>{t("button.takePayment")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
