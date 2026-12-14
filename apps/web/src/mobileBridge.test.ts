// 系统日历改期同步：验证「改期/改提前量 → 更新同一条事件（含提醒）」，而不是只建不改。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { calendar, schedule } = vi.hoisted(() => ({
  calendar: {
    requestPermissions: vi.fn(async () => ({ granted: true })),
    createEvent: vi.fn(async () => ({ id: '501' })),
    updateEvent: vi.fn(async () => ({ id: '501', updated: true })),
  },
  schedule: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, registerPlugin: () => calendar }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: { addListener: vi.fn() } }));
vi.mock('./api', () => ({ api: { schedule } }));

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
});

import { syncCalendarEvents } from './mobileBridge';
import { CALENDAR_LEDGER_KEY, LEGACY_CALENDAR_KEY } from './calendarSync';

const row = (dueDate: string, dueTime: string, reminderLead: number) => ({
  date: dueDate, version: 'v1', sourceExists: true, completionExists: false,
  task: { id: 't1', title: '交周报', description: '', dueDate, dueTime, status: 'todo', reminderLead },
}) as any;
const setRows = (...rows: ReturnType<typeof row>[]) => schedule.mockResolvedValue({ tasks: rows });

beforeEach(() => {
  store.clear();
  calendar.requestPermissions.mockClear();
  calendar.createEvent.mockClear();
  calendar.updateEvent.mockClear();
  schedule.mockReset();
});

describe('修改日程日期后的系统日历同步', () => {
  it('旧版记账自动迁移：首次按标题接管旧事件，不重复创建', async () => {
    store.set(LEGACY_CALENDAR_KEY, JSON.stringify(['t1']));
    setRows(row('2026-12-16', '09:00', 15));
    await syncCalendarEvents();
    expect(calendar.updateEvent).toHaveBeenCalledTimes(1);
    expect(calendar.createEvent).not.toHaveBeenCalled();
    expect(calendar.updateEvent.mock.calls[0][0]).toMatchObject({
      taskId: 't1', legacyTitle: '交周报', start: '2026-12-16T09:00:00', end: '2026-12-16T10:00:00', reminderMinutes: 15,
    });
    expect(store.has(LEGACY_CALENDAR_KEY)).toBe(false);
    expect(JSON.parse(store.get(CALENDAR_LEDGER_KEY) || '{}').t1.id).toBe('501');
  });

  it('改期 + 改提前量后覆盖同一事件，日期与提醒一起延后', async () => {
    setRows(row('2026-12-16', '09:00', 15));
    await syncCalendarEvents();
    calendar.updateEvent.mockClear();
    setRows(row('2026-12-20', '14:30', 60));
    await syncCalendarEvents();
    expect(calendar.createEvent).not.toHaveBeenCalled();
    expect(calendar.updateEvent).toHaveBeenCalledTimes(1);
    expect(calendar.updateEvent.mock.calls[0][0]).toMatchObject({
      taskId: 't1', eventId: '501', start: '2026-12-20T14:30:00', end: '2026-12-20T15:30:00', reminderMinutes: 60,
    });
    expect(calendar.updateEvent.mock.calls[0][0].legacyTitle).toBeUndefined();
  });

  it('提前（改到更早日期、到点提醒）同样触发更新', async () => {
    setRows(row('2026-12-20', '14:30', 60));
    await syncCalendarEvents();
    calendar.updateEvent.mockClear();
    setRows(row('2026-12-15', '08:00', 0));
    await syncCalendarEvents();
    expect(calendar.updateEvent.mock.calls[0][0]).toMatchObject({ start: '2026-12-15T08:00:00', reminderMinutes: 0 });
  });

  it('内容没变化时不再写日历', async () => {
    setRows(row('2026-12-16', '09:00', 15));
    await syncCalendarEvents();
    calendar.updateEvent.mockClear();
    setRows(row('2026-12-16', '09:00', 15));
    await syncCalendarEvents();
    expect(calendar.updateEvent).not.toHaveBeenCalled();
  });

  it('事件已被删除时回退为新建，并把新 ID 记账', async () => {
    calendar.updateEvent.mockResolvedValueOnce({ id: '', updated: false });
    setRows(row('2026-12-16', '09:00', 15));
    await syncCalendarEvents();
    expect(calendar.createEvent).toHaveBeenCalledTimes(1);
    expect(calendar.createEvent.mock.calls[0][0]).toMatchObject({ taskId: 't1', start: '2026-12-16T09:00:00' });
    expect(JSON.parse(store.get(CALENDAR_LEDGER_KEY) || '{}').t1.id).toBe('501');
  });

  it('全天日程改期后按全天时间写事件，提醒固定 09:00', async () => {
    setRows(row('2026-12-16', '', 15));
    await syncCalendarEvents();
    expect(calendar.updateEvent.mock.calls[0][0]).toMatchObject({
      allDay: true, start: '2026-12-16T00:00:00', end: '2026-12-16T23:59:00', reminderMinutes: 540,
    });
  });
});
