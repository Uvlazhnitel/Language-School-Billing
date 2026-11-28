import { useState, useEffect } from "react";
import type { TranslateFn } from "../lib/i18n";

export function PeriodPicker({
  year,
  month,
  months,
  onChange,
  t,
}: {
  year: number;
  month: number;
  months: string[];
  onChange: (year: number, month: number) => void;
  t: TranslateFn;
}) {
  const [draftYear, setDraftYear] = useState(String(year));
  useEffect(() => setDraftYear(String(year)), [year]);
  const applyYear = () => {
    const next = Number(draftYear);
    if (/^\d{4}$/.test(draftYear) && next > 0) onChange(next, month);
    else setDraftYear(String(year));
  };
  return (
    <div className="periodPicker">
      <select
        aria-label={t("field.month")}
        value={month}
        onChange={(event) => onChange(year, Number(event.target.value))}
      >
        {months.map((label, index) => (
          <option key={label} value={index + 1}>
            {label}
          </option>
        ))}
      </select>
      <input
        aria-label={t("field.year")}
        inputMode="numeric"
        maxLength={4}
        value={draftYear}
        onChange={(event) => setDraftYear(event.target.value)}
        onBlur={applyYear}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </div>
  );
}
