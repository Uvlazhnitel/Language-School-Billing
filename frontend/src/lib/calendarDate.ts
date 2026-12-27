export function calendarDate(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export type CalendarMonth = { year: number; month: number };

export function currentCalendarMonth(date = new Date()): CalendarMonth {
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

export function addCalendarMonths(period: CalendarMonth, amount: number): CalendarMonth {
  const ordinal = (period.year - 1) * 12 + period.month - 1 + amount;
  const monthIndex = Math.max(0, Math.min(9999 * 12 - 1, ordinal));
  return { year: Math.floor(monthIndex / 12) + 1, month: (monthIndex % 12) + 1 };
}

export function sameCalendarMonth(first: CalendarMonth, second: CalendarMonth): boolean {
  return first.year === second.year && first.month === second.month;
}
