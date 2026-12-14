// 系统日历同步记账与差异决策：修改日期/时间/提醒提前量后，事件与日历提醒都要跟着改。
// 旧版本只记「哪些任务已建过事件」，导致改期后日历里还是旧事件、旧提醒。
export type CalendarEventPayload = {
  title: string;
  notes: string;
  start: string;
  end: string;
  allDay: boolean;
  reminderMinutes: number;
};

export type CalendarLedgerEntry = { id: string; signature: string; legacy?: boolean };
export type CalendarLedger = Record<string, CalendarLedgerEntry>;
export type CalendarSyncItem = { taskId: string; payload: CalendarEventPayload };
export type CalendarSyncUpdate = CalendarSyncItem & { eventId?: string; legacyTitle?: string };
export type CalendarSyncDecision = { updates: CalendarSyncUpdate[]; unchanged: number };

export const CALENDAR_LEDGER_KEY = 'diary-calendar-events-v2';
export const LEGACY_CALENDAR_KEY = 'diary-calendar-synced';

/** 事件内容与提醒提前量的指纹，任何一项变化都要回写系统日历 */
export function calendarSignature(payload: CalendarEventPayload): string {
  return [payload.title, payload.notes, payload.start, payload.end, payload.allDay ? '1' : '0', payload.reminderMinutes].join('\u0001');
}

/** 旧版只存 taskId 数组，迁移成带空签名的记录，让首次同步按标题接管旧事件 */
export function migrateLegacyLedger(legacyIds: string[]): CalendarLedger {
  const ledger: CalendarLedger = {};
  for (const id of legacyIds) if (id) ledger[id] = { id: '', signature: '', legacy: true };
  return ledger;
}

/**
 * 差异决策：新任务先尝试按 taskId 接管/更新已有事件（找不到才新建），
 * 已记账但内容变化的任务直接更新；内容相同则跳过。
 */
export function planCalendarSync(items: CalendarSyncItem[], ledger: CalendarLedger): CalendarSyncDecision {
  const updates: CalendarSyncUpdate[] = [];
  let unchanged = 0;
  for (const item of items) {
    const signature = calendarSignature(item.payload);
    const entry = ledger[item.taskId];
    if (entry && entry.signature === signature) { unchanged++; continue; }
    updates.push({
      ...item,
      eventId: entry?.id || undefined,
      // legacy 条目没有事件 ID，允许插件按标题找旧事件并补写标识
      legacyTitle: !entry || entry.legacy ? item.payload.title : undefined,
    });
  }
  return { updates, unchanged };
}
