import { describe, expect, it } from 'vitest';
import { calendarSignature, migrateLegacyLedger, planCalendarSync, type CalendarEventPayload, type CalendarSyncItem } from './calendarSync';

const payload = (patch: Partial<CalendarEventPayload> = {}): CalendarEventPayload => ({
  title: '交周报', notes: '', start: '2026-12-16T09:00:00', end: '2026-12-16T10:00:00', allDay: false, reminderMinutes: 15, ...patch,
});
const item = (patch: Partial<CalendarEventPayload> = {}): CalendarSyncItem => ({ taskId: 't1', payload: payload(patch) });

describe('系统日历同步决策', () => {
  it('内容或提醒提前量任一变化都会产生新指纹', () => {
    const base = calendarSignature(payload());
    for (const patch of [
      { title: '交月报' }, { notes: '补充说明' }, { start: '2026-12-18T09:00:00' },
      { end: '2026-12-16T11:00:00' }, { allDay: true }, { reminderMinutes: 60 }, { reminderMinutes: -1 },
    ]) expect(calendarSignature(payload(patch))).not.toBe(base);
    expect(calendarSignature(payload())).toBe(base);
  });

  it('旧版 taskId 数组迁移为待接管条目', () => {
    expect(migrateLegacyLedger(['t1', 't2'])).toEqual({
      t1: { id: '', signature: '', legacy: true },
      t2: { id: '', signature: '', legacy: true },
    });
  });

  it('新任务先尝试接管，已记账任务内容变化才更新，未变化跳过', () => {
    const p = payload();
    const decision = planCalendarSync([item(), { taskId: 't2', payload: { ...p, title: '买菜' } }], {
      t2: { id: '77', signature: calendarSignature({ ...p, title: '旧标题' }) },
      t3: { id: '88', signature: calendarSignature(p) },
    });
    expect(decision.updates.map(u => u.taskId)).toEqual(['t1', 't2']);
    expect(decision.updates[0]).toMatchObject({ taskId: 't1', legacyTitle: '交周报' });
    expect(decision.updates[0].eventId).toBeUndefined();
    expect(decision.updates[1]).toMatchObject({ taskId: 't2', eventId: '77' });
    expect(decision.updates[1].legacyTitle).toBeUndefined();
    expect(decision.unchanged).toBe(0);

    const unchanged = planCalendarSync([item()], { t1: { id: '42', signature: calendarSignature(p) } });
    expect(unchanged.updates).toEqual([]);
    expect(unchanged.unchanged).toBe(1);
  });

  it('改期（日期/时间）与改提前量都会被判定为需要回写', () => {
    const ledger = { t1: { id: '42', signature: calendarSignature(payload()) } };
    expect(planCalendarSync([item({ start: '2026-12-20T09:00:00', end: '2026-12-20T10:00:00' })], ledger).updates).toHaveLength(1);
    expect(planCalendarSync([item({ reminderMinutes: 120 })], ledger).updates).toHaveLength(1);
    expect(planCalendarSync([item({ allDay: true, start: '2026-12-16T00:00:00', end: '2026-12-16T23:59:00', reminderMinutes: 540 })], ledger).updates).toHaveLength(1);
  });

  it('legacy 条目即使有事件 ID 也允许按标题兜底', () => {
    const decision = planCalendarSync([item()], { t1: { id: '', signature: '', legacy: true } });
    expect(decision.updates[0].legacyTitle).toBe('交周报');
  });
});
