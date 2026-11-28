import type {
  StudentAgeFilter,
  StudentBalanceFilter,
  StudentDebtFilter,
  StudentListControls,
  StudentSortOption,
  StudentStatusFilter,
} from "./studentListControls";

export type StudentQuickFilterKey = "active" | "debt" | "all";

type StudentQuickFilterDefaults = {
  statusFilter: StudentStatusFilter;
  debtFilter: StudentDebtFilter;
  balanceFilter: StudentBalanceFilter;
  ageFilter: StudentAgeFilter;
  sortOption: StudentSortOption;
};

export const studentQuickFilterDefaults: StudentQuickFilterDefaults = {
  statusFilter: "active",
  debtFilter: "all",
  balanceFilter: "all",
  ageFilter: "all",
  sortOption: "created_desc",
};

export function isStudentQuickFilterActive(
  key: StudentQuickFilterKey,
  controls: StudentListControls
): boolean {
  if (key === "debt") return controls.debtFilter === "debt_only";
  return controls.statusFilter === key && controls.debtFilter === "all";
}

export function toggleStudentQuickFilter(
  key: StudentQuickFilterKey,
  controls: StudentListControls
): StudentListControls {
  return {
    ...controls,
    statusFilter: key === "active" ? "active" : "all",
    debtFilter: key === "debt" ? "debt_only" : "all",
  };
}

export function hasActiveAdvancedStudentFilters(controls: StudentListControls): boolean {
  return (
    (controls.statusFilter !== studentQuickFilterDefaults.statusFilter &&
      controls.statusFilter !== "all") ||
    (controls.debtFilter !== studentQuickFilterDefaults.debtFilter &&
      controls.debtFilter !== "debt_only") ||
    controls.balanceFilter !== studentQuickFilterDefaults.balanceFilter ||
    controls.ageFilter !== studentQuickFilterDefaults.ageFilter ||
    (controls.sortOption !== studentQuickFilterDefaults.sortOption &&
      controls.sortOption !== "created_desc")
  );
}
