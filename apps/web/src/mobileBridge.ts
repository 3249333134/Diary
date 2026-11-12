// 仅在 Capacitor 原生环境（安卓 App）生效的桥接层：
// 1) 临近日程本地通知：开始前 15 分钟弹窗提醒（不足 15 分钟则立即提醒）；
// 2) 日程写入手机系统日历：新建/同步时自动创建，避免重复（按任务 ID 记账）。
import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { api, type ActionRow } from './api';
import { planClock } from './planFilters';

type CalendarPluginInterface = {
  requestPermissions(): Promise<{ granted: boolean }>;
  createEvent(options: { title: string; notes?: string; start: string; end: string; allDay?: boolean }): Promise<{ id: string }>;
};
const CalendarPlugin = registerPlugin<CalendarPluginInterface>('CalendarPlugin');

const NOTIFY_IDS_KEY = 'diary-notify-ids';
const CALENDAR_SYNCED_KEY = 'diary-calendar-synced';
const LEAD_MINUTES = 15;

const isNative = () => Capacitor.isNativePlatform();
const loadSet = (key: string) => { try { return new Set<string>(JSON.parse(localStorage.getItem(key) || '[]') as string[]); } catch { return new Set<string>(); } };
const saveSet = (key: string, values: Set<string>) => { try { localStorage.setItem(key, JSON.stringify([...values])); } catch { /* 忽略 */ } };
const hashId = (text: string) => { let h = 0; for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) | 0; return Math.abs(h) % 2100000000 || 1; };

/** 行的"发生时刻"：优先截止，其次计划日期，持续任务取其截止端。 */
function rowPoint(row: ActionRow): { date: string; time: string } {
  const t = row.task, span = row.span;
  if (span) return { date: span.end.slice(0, 10), time: span.end.slice(11) || '23:59' };
  const date = t.dueDate || t.plannedDate || t.startDate || '';
  const time = (t.dueDate ? t.dueTime : t.time) || (date === t.startDate ? t.startTime : '') || '';
  return { date, time };
}

const activeRow = (row: ActionRow) => !row.task.deletedAt && row.task.status !== 'cancelled' && !row.task.done;

async function refreshReminders() {
  if (!isNative()) return;
  const today = planClock().date;
  const to = shift(today, 30);
  let rows: ActionRow[];
  try { rows = (await api.schedule(today, to)).tasks; } catch (error) { console.warn('[mobile] 读取日程失败', error); return; }

  // —— 本地通知：先取消旧计划再按最新数据重排 ——
  try {
    const oldIds = [...loadSet(NOTIFY_IDS_KEY)];
    if (oldIds.length) await LocalNotifications.cancel({ notifications: oldIds.map(id => ({ id: Number(id) })) });
    const permission = await LocalNotifications.checkPermissions();
    if (permission.display !== 'granted') {
      const requested = await LocalNotifications.requestPermissions();
      if (requested.display !== 'granted') return;
    }
    const now = Date.now();
    const notifications = [] as { id: number; title: string; body: string; schedule: { at: Date; allowWhileIdle: boolean } }[];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!activeRow(row)) continue;
      const { date, time } = rowPoint(row);
      if (!date || date < today) continue;
      const at = Date.parse(`${date}T${time || '09:00'}:00`);
      if (!Number.isFinite(at)) continue;
      const fireAt = Math.max(at - LEAD_MINUTES * 60000, now + 20000);
      if (fireAt - at > 60000 || at < now) continue; // 已开始或错过窗口的不再提醒
      const key = `${row.task.id}@${date}T${time}`;
      if (seen.has(key)) continue;
      seen.add(key);
      notifications.push({ id: hashId(key), title: '日程提醒', body: `${row.task.title} · ${time ? `${time} 开始` : '今天'}（提前 ${LEAD_MINUTES} 分钟）`, schedule: { at: new Date(fireAt), allowWhileIdle: true } });
    }
    if (notifications.length) await LocalNotifications.schedule({ notifications });
    saveSet(NOTIFY_IDS_KEY, new Set(notifications.map(n => String(n.id))));
  } catch (error) { console.warn('[mobile] 排期提醒失败', error); }
}

async function syncCalendarEvents() {
  if (!isNative()) return;
  const today = planClock().date;
  const to = shift(today, 90);
  let rows: ActionRow[];
  try { rows = (await api.schedule(today, to)).tasks; } catch (error) { console.warn('[mobile] 读取日程失败', error); return; }

  const synced = loadSet(CALENDAR_SYNCED_KEY);
  const pending = rows.filter(row => {
    if (!activeRow(row)) return false;
    const { date } = rowPoint(row);
    return !!date && date >= today && !synced.has(row.task.id);
  });
  if (!pending.length) return;
  try {
    const { granted } = await CalendarPlugin.requestPermissions();
    if (!granted) return;
    for (const row of pending) {
      const { date, time } = rowPoint(row), allDay = !time;
      const start = `${date}T${allDay ? '00:00' : time}:00`;
      const end = allDay ? `${date}T23:59:00` : `${date}T${addMinutes(time, 60)}:00`;
      await CalendarPlugin.createEvent({ title: row.task.title, notes: row.task.description || '', start, end, allDay });
      synced.add(row.task.id);
      saveSet(CALENDAR_SYNCED_KEY, synced); // 逐条记账，避免中途失败或并发重写
    }
  } catch (error) { console.warn('[mobile] 写入系统日历失败', error); }
}

function shift(date: string, days: number) { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
function addMinutes(time: string, minutes: number) { const [h, m] = time.split(':').map(Number); const total = h * 60 + m + minutes; return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`; }

let initialized = false, timer: ReturnType<typeof setTimeout> | undefined, running = false;
const runBridge = async () => {
  if (running) return;
  running = true;
  try { await refreshReminders(); await syncCalendarEvents(); }
  finally { running = false; }
};
const debouncedRefresh = () => { clearTimeout(timer); timer = setTimeout(() => { void runBridge(); }, 3000); };

export function initMobileBridge() {
  if (initialized || !isNative()) return;
  initialized = true;
  void runBridge();
  window.addEventListener('diary-plan-mutated', debouncedRefresh);
  window.addEventListener('diary-account-change', debouncedRefresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') debouncedRefresh(); });
  setInterval(debouncedRefresh, 10 * 60000);
}
