import type { ReactNode } from "react";
import { ControlIcon } from "./ControlIcon";

type FilterToolbarProps = {
  primaryAction?: ReactNode;
  search?: ReactNode;
  filters?: ReactNode;
  quickFilters?: ReactNode;
  advancedFilters?: ReactNode;
  advancedFiltersOpen?: boolean;
  onToggleAdvancedFilters?: () => void;
  advancedFiltersLabel?: string;
  hasActiveAdvancedFilters?: boolean;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
  clearLabel?: string;
  secondaryActions?: ReactNode;
  footer?: ReactNode;
};

export function FilterToolbar({
  primaryAction,
  search,
  filters,
  quickFilters,
  advancedFilters,
  advancedFiltersOpen = false,
  onToggleAdvancedFilters,
  advancedFiltersLabel,
  hasActiveAdvancedFilters = false,
  hasActiveFilters = false,
  onClearFilters,
  clearLabel,
  secondaryActions,
  footer,
}: FilterToolbarProps) {
  const effectiveAdvancedFilters = advancedFilters ?? filters;
  const shouldShowAdvancedFilters =
    advancedFilters !== undefined ? advancedFiltersOpen && effectiveAdvancedFilters : effectiveAdvancedFilters;

  return (
    <div className="controls controls--wrap filterToolbar">
      <div className="filterToolbarTopRow">
        {primaryAction}
        {search && (
          <div className="filterToolbarSearch">
            <ControlIcon name="search" />
            {search}
          </div>
        )}
        {quickFilters}
        {advancedFilters === undefined && filters}
        <div className="filterToolbarTrailing">
          {advancedFiltersLabel && onToggleAdvancedFilters && (
            <button
              type="button"
              className={`filterToggleButton ${
                advancedFiltersOpen || hasActiveAdvancedFilters ? "active" : ""
              }`}
              aria-expanded={advancedFiltersOpen}
              onClick={onToggleAdvancedFilters}
            >
              {advancedFiltersLabel}
            </button>
          )}
          {hasActiveFilters && onClearFilters && clearLabel && (
            <button type="button" className="controlText" onClick={onClearFilters}>
              {clearLabel}
            </button>
          )}
          {secondaryActions}
        </div>
      </div>
      {advancedFilters !== undefined && shouldShowAdvancedFilters && (
        <div className="filterToolbarAdvancedRow">{advancedFilters}</div>
      )}
      {footer && <div className="filterToolbarFooter">{footer}</div>}
    </div>
  );
}
