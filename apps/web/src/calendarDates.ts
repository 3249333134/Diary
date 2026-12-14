export type CalendarView = 'fortnight' | 'month';

export function shiftDate(date: string, days: number) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function calendarRange(anchor: string, view: CalendarView) {
  const first = view === 'month' ? `${anchor.slice(0, 7)}-01` : anchor;
  const weekday = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const from = shiftDate(first, -weekday);
  return { from, to: shiftDate(from, view === 'month' ? 41 : 13) };
}

/** 翻期：月视图跨月（取月初避免 31 日溢出），双周 ±14 天 */
export function stepAnchor(anchor: string, view: CalendarView, direction: number) {
  if (view === 'month') {
    const next = new Date(anchor + 'T12:00:00Z');
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + direction);
    return next.toISOString().slice(0, 10);
  }
  return shiftDate(anchor, direction * 14);
}
