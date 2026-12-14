import { describe, expect, it } from 'vitest';
import { calendarRange, shiftDate, stepAnchor } from './calendarDates';

describe('two-week calendar ranges', () => {
  it('starts on Monday and includes both complete weeks, including a Sunday anchor', () => {
    for (const date of ['2026-10-19', '2026-10-21', '2026-10-25']) {
      expect(calendarRange(date, 'fortnight')).toEqual({ from: '2026-10-19', to: '2026-11-01' });
    }
  });
  it('crosses years and leap days without device timezone conversions', () => {
    expect(calendarRange('2026-12-31', 'fortnight')).toEqual({ from: '2026-12-28', to: '2027-01-10' });
    expect(calendarRange('2028-02-29', 'fortnight')).toEqual({ from: '2028-02-28', to: '2028-03-12' });
  });
  it('navigates fortnights without overlap', () => {
    const range = calendarRange('2026-10-21', 'fortnight');
    expect(calendarRange(shiftDate('2026-10-21', 14), 'fortnight').from).toBe(shiftDate(range.to, 1));
  });
  it('keeps the six-week month range', () => {
    expect(calendarRange('2026-10-21', 'month')).toEqual({ from: '2026-09-28', to: '2026-11-08' });
  });
});

describe('stepAnchor', () => {
  it('steps a fortnight by 14 days in both directions', () => {
    expect(stepAnchor('2026-10-21', 'fortnight', 1)).toBe('2026-11-04');
    expect(stepAnchor('2026-10-21', 'fortnight', -1)).toBe('2026-10-07');
  });
  it('steps a month to its first day, across year boundaries', () => {
    expect(stepAnchor('2026-12-21', 'month', 1)).toBe('2027-01-01');
    expect(stepAnchor('2027-01-05', 'month', -1)).toBe('2026-12-01');
    expect(stepAnchor('2026-01-31', 'month', 1)).toBe('2026-02-01');
  });
});
