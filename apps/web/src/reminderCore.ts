import type { ActionRow } from './api';

/** 日程到点提醒的共享逻辑：原生本地通知与浏览器轮询使用同一套判定。 */

const LEAD_KEY = 'diary.reminder.lead';
const DISMISSED_KEY = 'diary.reminder.dismissed';

export const DEFAULT_LEAD_MINUTES = 15;
export const MAX_LEAD_MINUTES = 1440;
/** 重复提醒间隔：第一次按提前量弹出，之后每 5 分钟再提醒一次 */
export const REMINDER_INTERVAL_MINUTES = 5;
export const LEAD_PRESETS = [5, 10, 15, 30, 60, 120, 1440];
export const REMINDER_CHANGED_EVENT = 'diary-reminder-changed';
export const REMINDER_FIRED_EVENT = 'diary-reminder-fired';

export type ReminderFired = { key: string; taskId: string; title: string; date: string; time: string };

const storage = () => {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; }
};

const dispatch = (name: string, detail?: unknown) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name, { detail }));
};

/** 提前量收敛到 0–1440 分钟，非法值退回默认 15 分钟 */
export function clampLead(minutes: number) {
  if (!Number.isFinite(minutes)) return DEFAULT_LEAD_MINUTES;
  return Math.max(0, Math.min(MAX_LEAD_MINUTES, Math.round(minutes)));
}

export function getReminderLeadMinutes() {
  const raw = storage()?.getItem(LEAD_KEY);
  if (raw == null || raw === '') return DEFAULT_LEAD_MINUTES;
  const value = Number(raw);
  return Number.isFinite(value) ? clampLead(value) : DEFAULT_LEAD_MINUTES;
}

export function setReminderLeadMinutes(minutes: number) {
  const value = clampLead(minutes);
  try { storage()?.setItem(LEAD_KEY, String(value)); } catch { /* 忽略存储失败 */ }
  dispatch(REMINDER_CHANGED_EVENT, { minutes: value });
  return value;
}

/** 任务级提醒生效值：-1 不提醒（返回 null）；0 到点；>0 提前分钟；未设置=跟随全局 */
export function taskReminderLead(task: { reminderLead?: number | null }, fallback: number = getReminderLeadMinutes()): number | null {
  if (task.reminderLead === -1) return null;
  if (typeof task.reminderLead === 'number') return clampLead(task.reminderLead);
  return clampLead(fallback);
}

/** 提醒选项共用列表：value 为 reminderLead 编码（'default' 表示跟随全局） */
export const REMINDER_CHOICES = [
  { value: 'default', label: '跟随全局设置' },
  { value: '-1', label: '不提醒' },
  { value: '0', label: '到点时提醒' },
  { value: '5', label: '提前 5 分钟' },
  { value: '10', label: '提前 10 分钟' },
  { value: '15', label: '提前 15 分钟' },
  { value: '30', label: '提前 30 分钟' },
  { value: '60', label: '提前 1 小时' },
  { value: '1440', label: '提前 1 天' },
];
export const reminderChoiceValue = (lead?: number | null) => lead === -1 || typeof lead === 'number' ? String(lead) : 'default';
export const reminderChoiceLead = (value: string): number | null => value === 'default' ? null : value === '-1' ? -1 : clampLead(Number(value));

/** 任务级提醒次数：缺省 1 次，最多 10 次 */
export const REMINDER_COUNT_CHOICES = [
  { value: '1', label: '1 次（不重复）' },
  { value: '2', label: '2 次（每隔 5 分钟）' },
  { value: '3', label: '3 次（每隔 5 分钟）' },
  { value: '5', label: '5 次（每隔 5 分钟）' },
  { value: '10', label: '10 次（每隔 5 分钟）' },
];
export function taskReminderCount(task: { reminderCount?: number | null }): number {
  const value = Number(task.reminderCount);
  return Number.isFinite(value) && value >= 1 ? Math.min(10, Math.round(value)) : 1;
}
/** 第 index 次提醒（从 0 起）的键；第一次保持旧键格式，兼容既有忽略记录 */
export const reminderOccurrenceKey = (base: string, index: number) => index === 0 ? base : `${base}#${index + 1}`;

/** 行的事发时刻：持续任务取截止端，普通任务取截止日期/时间 */
export function rowPoint(row: ActionRow): { date: string; time: string } {
  const task = row.task, span = row.span;
  if (span) return { date: span.end.slice(0, 10), time: span.end.slice(11) || '23:59' };
  const date = task.dueDate || task.plannedDate || task.startDate || '';
  const time = (task.dueDate ? task.dueTime : task.time) || (date === task.startDate ? task.startTime : '') || '';
  return { date, time };
}

export function activeRow(row: ActionRow) {
  return !row.task.deletedAt && row.task.status !== 'cancelled' && row.task.status !== 'done' && !row.task.done;
}

export const reminderKey = (taskId: string, date: string, time: string) => `${taskId}@${date}T${time}`;

type Dismissed = Record<string, number>;
const loadDismissed = (now: number): Dismissed => {
  let parsed: unknown;
  try { parsed = JSON.parse(storage()?.getItem(DISMISSED_KEY) || '{}'); } catch { return {}; }
  if (!parsed || typeof parsed !== 'object') return {};
  const kept: Dismissed = {};
  for (const [key, expiry] of Object.entries(parsed as Dismissed)) if (Number(expiry) > now) kept[key] = Number(expiry);
  return kept;
};
const saveDismissed = (value: Dismissed) => {
  try { storage()?.setItem(DISMISSED_KEY, JSON.stringify(value)); } catch { /* 忽略存储失败 */ }
};

/** 同一天的提醒只忽略到当天 23:59，次日自动重新参与提醒 */
export function reminderDismissExpiry(date: string) {
  const at = Date.parse(`${date}T23:59:59.999`);
  return Number.isFinite(at) ? at : Date.now();
}

export function isReminderDismissed(key: string, now = Date.now()) {
  return (loadDismissed(now)[key] || 0) > now;
}

export function dismissReminder(key: string, date: string, now = Date.now()) {
  const value = loadDismissed(now);
  value[key] = reminderDismissExpiry(date);
  saveDismissed(value);
}

/** 事发时刻：只有日期时按当天 09:00 提醒 */
export function reminderPointAt(point: { date: string; time: string }) {
  const at = Date.parse(`${point.date}T${point.time || '09:00'}:00`);
  return Number.isFinite(at) ? at : NaN;
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** 提前量的人类描述：0 → 到点，60 → 1 小时，1440 → 1 天 */
export function leadLabel(minutes: number = getReminderLeadMinutes()) {
  const value = clampLead(minutes);
  if (value === 0) return '到点';
  if (value % 1440 === 0) return `提前 ${value / 1440} 天`;
  if (value % 60 === 0) return `提前 ${value / 60} 小时`;
  return `提前 ${value} 分钟`;
}

/** 展示用：这次日程将在什么时候提醒（按当前提前量设置换算） */
export function reminderFireText(dueDate: string, dueTime?: string, lead: number = getReminderLeadMinutes(), count = 1) {
  const at = reminderPointAt({ date: dueDate, time: dueTime || '' });
  if (!Number.isFinite(at)) return '';
  const fire = new Date(at - clampLead(lead) * 60000);
  const point = `${Number(dueDate.slice(5, 7))}-${Number(dueDate.slice(8, 10))} ${dueTime || '09:00'}`;
  const fireDay = `${Number(String(fire.getMonth() + 1))}-${fire.getDate()}`;
  const fireTime = `${pad2(fire.getHours())}:${pad2(fire.getMinutes())}`;
  const when = fireDay === `${Number(dueDate.slice(5, 7))}-${Number(dueDate.slice(8, 10))}` ? fireTime : `${fireDay} ${fireTime}`;
  const repeat = taskReminderCount({ reminderCount: count }) > 1 ? `，共 ${taskReminderCount({ reminderCount: count })} 次（每隔 ${REMINDER_INTERVAL_MINUTES} 分钟）` : '';
  return `${leadLabel(lead)}提醒：日程 ${point} 开始，将在 ${when} 弹出提醒${repeat}`;
}

/** 到点提醒判定：提前量已到、还没开始、未被忽略 */
export function dueReminders(
  rows: readonly ActionRow[],
  now = Date.now(),
  lead = getReminderLeadMinutes(),
  dismissed: (key: string, at: number) => boolean = isReminderDismissed,
) {
  const result: ReminderFired[] = [], seen = new Set<string>();
  for (const row of rows) {
    if (!activeRow(row)) continue;
    const rowLead = taskReminderLead(row.task, lead);
    if (rowLead === null) continue; // 该日程设置为不提醒
    const point = rowPoint(row);
    if (!point.date) continue;
    const at = reminderPointAt(point);
    if (!Number.isFinite(at)) continue;
    const firstFire = at - rowLead * 60000;
    if (firstFire > now) continue;
    const base = reminderKey(row.task.id, point.date, point.time);
    // 每次轮询最多推一次：找到最早一个到点且未忽略的批次，关掉后下一次轮询接着下一批。
    // 单次提醒保持原行为（开始时刻即结束）；显式设置多次才延续到开始后。
    const count = taskReminderCount(row.task);
    if (count === 1 && now >= at) continue;
    for (let index = 0; index < count; index++) {
      const fireAt = firstFire + index * REMINDER_INTERVAL_MINUTES * 60000;
      if (fireAt > now) break;
      const key = reminderOccurrenceKey(base, index);
      if (seen.has(key) || dismissed(key, now)) continue;
      seen.add(key);
      result.push({ key, taskId: row.task.id, title: row.task.title, date: point.date, time: point.time });
      break;
    }
  }
  return result;
}
