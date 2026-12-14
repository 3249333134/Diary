import { beforeEach, describe, expect, it } from 'vitest';
import { todoSchema, resolveScheduleSpan } from '@diary/contracts';
import type { ActionRow } from './api';
import {
  DEFAULT_LEAD_MINUTES, MAX_LEAD_MINUTES, clampLead, dismissReminder, dueReminders, getReminderLeadMinutes,
  isReminderDismissed, reminderDismissExpiry, reminderKey, rowPoint, setReminderLeadMinutes,
} from './reminderCore';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } },
});

const row = (id: string, patch: object = {}, spanPatch: object = {}): ActionRow => {
  const task = todoSchema.parse({ id, title: `任务 ${id}`, dueDate: '2026-11-17', dueTime: '18:00', ...patch });
  return { date: '2026-11-17', version: 'v1', task, span: resolveScheduleSpan(task), ...spanPatch } as ActionRow;
};
const at = (time: string) => Date.parse(`2026-11-17T${time}:00`);

beforeEach(() => store.clear());

describe('reminder lead minutes', () => {
  it('defaults to 15 and clamps invalid values into 0–1440', () => {
    expect(getReminderLeadMinutes()).toBe(DEFAULT_LEAD_MINUTES);
    expect(clampLead(Number.NaN)).toBe(DEFAULT_LEAD_MINUTES);
    expect(clampLead(-30)).toBe(0);
    expect(clampLead(MAX_LEAD_MINUTES + 600)).toBe(MAX_LEAD_MINUTES);
    expect(clampLead(29.6)).toBe(30);
  });
  it('persists a clamped value', () => {
    expect(setReminderLeadMinutes(45)).toBe(45);
    expect(getReminderLeadMinutes()).toBe(45);
    expect(setReminderLeadMinutes(99999)).toBe(MAX_LEAD_MINUTES);
    expect(getReminderLeadMinutes()).toBe(MAX_LEAD_MINUTES);
  });
});

describe('dismissed reminders', () => {
  it('expires at the end of the reminder day', () => {
    const key = reminderKey('a', '2026-11-17', '18:00');
    dismissReminder(key, '2026-11-17', at('10:00'));
    expect(isReminderDismissed(key, at('17:59'))).toBe(true);
    expect(reminderDismissExpiry('2026-11-17')).toBe(Date.parse('2026-11-17T23:59:59.999'));
    expect(isReminderDismissed(key, Date.parse('2026-11-18T00:01:00'))).toBe(false);
  });
});

describe('due reminders', () => {
  it('repeats the configured number of times every 5 minutes and respects each dismissal', () => {
    const rows = [row('repeat', { reminderCount: 3 })];
    const base = reminderKey('repeat', '2026-11-17', '18:00');
    const first = dueReminders(rows, at('17:46'), 15);
    expect(first.map(item => item.key)).toEqual([base]);
    dismissReminder(base, '2026-11-17', at('17:46'));
    const second = dueReminders(rows, at('17:51'), 15);
    expect(second.map(item => item.key)).toEqual([`${base}#2`]);
    dismissReminder(`${base}#2`, '2026-11-17', at('17:51'));
    const third = dueReminders(rows, at('17:56'), 15);
    expect(third.map(item => item.key)).toEqual([`${base}#3`]);
    dismissReminder(`${base}#3`, '2026-11-17', at('17:56'));
    expect(dueReminders(rows, at('18:01'), 15)).toHaveLength(0);
  });
  it('fires inside the lead window and not before it or after the start', () => {
    const rows = [row('a')];
    expect(dueReminders(rows, at('17:30'), 15)).toHaveLength(0);
    expect(dueReminders(rows, at('17:46'), 15)).toHaveLength(1);
    expect(dueReminders(rows, at('18:00'), 15)).toHaveLength(0);
  });
  it('respects the configured lead time', () => {
    const rows = [row('a')];
    expect(dueReminders(rows, at('15:30'), 15)).toHaveLength(0);
    expect(dueReminders(rows, at('15:30'), 180)).toHaveLength(1);
  });
  it('skips finished, cancelled, deleted and undated rows', () => {
    const rows = [
      row('done', { done: true }), row('status', { status: 'done' }), row('cancelled', { status: 'cancelled' }),
      row('deleted', { deletedAt: '2026-11-17T08:00:00Z' }), row('undated', { dueDate: '' }),
    ];
    expect(dueReminders(rows, at('17:50'), 15)).toHaveLength(0);
  });
  it('uses the deadline end for a continuous task and skips dismissed keys', () => {
    const continuous = row('c', { startDate: '2026-11-17', startTime: '09:00', dueTime: '18:00' });
    expect(rowPoint(continuous)).toEqual({ date: '2026-11-17', time: '18:00' });
    const key = reminderKey('c', '2026-11-17', '18:00');
    dismissReminder(key, '2026-11-17', at('17:40'));
    expect(dueReminders([continuous], at('17:50'), 15)).toHaveLength(0);
  });
});
