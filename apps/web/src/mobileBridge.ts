// 提醒与系统日历桥接：
// 1) 安卓 App 用本地通知（提前量可配置），前台收到通知时转为应用内弹窗；
// 2) 浏览器端没有本地通知，改为 60 秒轮询日程并在到点时派发同一事件；
// 3) 日程写入手机系统日历：新建/同步时自动创建，避免重复（按任务 ID 记账）。
import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { api, type ActionRow } from './api';
import { planClock } from './planFilters';
import {
  activeRow, dueReminders, getReminderLeadMinutes, reminderKey, reminderOccurrenceKey, rowPoint,
  taskReminderCount, taskReminderLead, REMINDER_INTERVAL_MINUTES,
  REMINDER_CHANGED_EVENT, REMINDER_FIRED_EVENT, type ReminderFired,
} from './reminderCore';
import {
  CALENDAR_LEDGER_KEY, LEGACY_CALENDAR_KEY, calendarSignature, migrateLegacyLedger,
  planCalendarSync, type CalendarEventPayload, type CalendarLedger, type CalendarSyncItem,
} from './calendarSync';

type CalendarPluginInterface = {
  requestPermissions(): Promise<{ granted: boolean }>;
  createEvent(options: CalendarEventPayload & { taskId: string }): Promise<{ id: string }>;
  updateEvent(options: CalendarEventPayload & { taskId: string; eventId?: string; legacyTitle?: string }): Promise<{ id: string; updated: boolean }>;
};
const CalendarPlugin = registerPlugin<CalendarPluginInterface>('CalendarPlugin');

const NOTIFY_IDS_KEY = 'diary-notify-ids';
/**
 * 提醒专用渠道：IMPORTANCE_HIGH(4) 才会横幅+锁屏显示。
 * v2：渠道 importance 在创建后无法升级，老安装若已生成低优先级同名渠道，
 * 必须换新 ID 才能拿到高优先级；启动时会删除旧渠道。
 */
const REMINDER_CHANNEL = 'diary-reminders-v2';
const LEGACY_CHANNELS = ['diary-reminders'];

const isNative = () => Capacitor.isNativePlatform();
const loadSet = (key: string) => { try { return new Set<string>(JSON.parse(localStorage.getItem(key) || '[]') as string[]); } catch { return new Set<string>(); } };
const saveSet = (key: string, values: Set<string>) => { try { localStorage.setItem(key, JSON.stringify([...values])); } catch { /* 忽略 */ } };
const hashId = (text: string) => { let h = 0; for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) | 0; return Math.abs(h) % 2100000000 || 1; };
const dispatchFired = (detail: ReminderFired) => window.dispatchEvent(new CustomEvent(REMINDER_FIRED_EVENT, { detail }));

/** 创建高优先级通知渠道（幂等）：横幅弹出 + 声音 + 振动 + 锁屏可见 */
async function ensureReminderChannel() {
  try {
    for (const legacy of LEGACY_CHANNELS) {
      try { await LocalNotifications.deleteChannel({ id: legacy }); } catch { /* 不存在则忽略 */ }
    }
    const { channels } = await LocalNotifications.listChannels();
    if (channels.some(channel => channel.id === REMINDER_CHANNEL)) return;
    await LocalNotifications.createChannel({
      id: REMINDER_CHANNEL, name: '日程提醒', description: '日程到点前的提醒通知',
      importance: 4, visibility: 1, sound: 'default', vibration: true,
    });
  } catch (error) { console.warn('[mobile] 创建通知渠道失败', error); }
}

async function refreshReminders() {
  if (!isNative()) return;
  const today = planClock().date;
  // 改期可能把提醒延后到一两个月后，窗口要覆盖到，否则新日期不会排期
  const to = shift(today, 60);
  let rows: ActionRow[];
  try { rows = (await api.schedule(today, to)).tasks; } catch (error) { console.warn('[mobile] 读取日程失败', error); return; }
  const lead = getReminderLeadMinutes();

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
    await ensureReminderChannel();
    const notifications = [] as { id: number; title: string; body: string; schedule: { at: Date; allowWhileIdle: boolean }; channelId: string; extra: ReminderFired }[];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!activeRow(row)) continue;
      const rowLead = taskReminderLead(row.task, lead);
      if (rowLead === null) continue; // 该日程设置为不提醒
      const { date, time } = rowPoint(row);
      if (!date || date < today) continue;
      const at = Date.parse(`${date}T${time || '09:00'}:00`);
      if (!Number.isFinite(at)) continue;
      const base = reminderKey(row.task.id, date, time);
      const count = taskReminderCount(row.task);
      if (count === 1 && at < now) continue; // 单次提醒保持原行为
      for (let index = 0; index < count; index++) {
        const nominal = at - rowLead * 60000 + index * REMINDER_INTERVAL_MINUTES * 60000;
        if (nominal < now - 60000) continue; // 已错过的批次交给应用内提醒补发
        const fireAt = Math.max(nominal, now + 20000);
        const key = reminderOccurrenceKey(base, index);
        if (seen.has(key)) continue;
        seen.add(key);
        const extra: ReminderFired = { key, taskId: row.task.id, title: row.task.title, date, time };
        notifications.push({
          id: hashId(key), title: '日程提醒', channelId: REMINDER_CHANNEL,
          body: `${row.task.title} · ${time ? `${time} 开始` : '今天'}${rowLead ? `（提前 ${rowLead >= 60 ? `${rowLead / 60} 小时` : `${rowLead} 分钟`}）` : ''}${count > 1 ? ` · 第 ${index + 1}/${count} 次` : ''}`,
          schedule: { at: new Date(fireAt), allowWhileIdle: true }, extra,
        });
      }
    }
    if (notifications.length) await LocalNotifications.schedule({ notifications });
    saveSet(NOTIFY_IDS_KEY, new Set(notifications.map(n => String(n.id))));
  } catch (error) { console.warn('[mobile] 排期提醒失败', error); }
}

/** 前台收到系统通知时改为应用内弹窗，避免只看到横幅错过内容 */
function listenForegroundNotifications() {
  void LocalNotifications.addListener('localNotificationReceived', notification => {
    const extra = notification.extra as Partial<ReminderFired> | undefined;
    if (!extra?.key || !extra.taskId || !extra.date) return;
    dispatchFired({ key: extra.key, taskId: extra.taskId, title: extra.title || '日程提醒', date: extra.date, time: extra.time || '' });
  });
}

/** 记账：taskId → { 系统日历事件 ID, 内容指纹 }。旧版只存 taskId 数组，首次自动迁移。 */
const loadLedger = (): CalendarLedger => { try { return JSON.parse(localStorage.getItem(CALENDAR_LEDGER_KEY) || '{}') as CalendarLedger; } catch { return {}; } };
const saveLedger = (value: CalendarLedger) => { try { localStorage.setItem(CALENDAR_LEDGER_KEY, JSON.stringify(value)); } catch { /* 忽略 */ } };
function ensureCalendarLedger(): CalendarLedger {
  const ledger = loadLedger();
  try {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_CALENDAR_KEY) || 'null');
    if (Array.isArray(legacy)) {
      for (const [id, entry] of Object.entries(migrateLegacyLedger(legacy as string[]))) if (!ledger[id]) ledger[id] = entry;
      saveLedger(ledger);
      localStorage.removeItem(LEGACY_CALENDAR_KEY);
    }
  } catch { /* 旧记账损坏则忽略 */ }
  return ledger;
}

export async function syncCalendarEvents() {
  if (!isNative()) return;
  const today = planClock().date;
  // 改期可能推到很久以后或挪到刚过去的日期，读取范围比提醒窗口更宽
  let rows: ActionRow[];
  try { rows = (await api.schedule(shift(today, -30), shift(today, 365))).tasks; } catch (error) { console.warn('[mobile] 读取日程失败', error); return; }

  const ledger = ensureCalendarLedger();
  const byTask = new Map<string, CalendarSyncItem>();
  for (const row of rows) {
    if (!activeRow(row) || byTask.has(row.task.id)) continue;
    const { date, time } = rowPoint(row);
    if (!date) continue;
    const allDay = !time;
    const rowLead = taskReminderLead(row.task, getReminderLeadMinutes());
    // 系统日历提醒：全天日程固定 09:00（相对 00:00 为 540 分钟），定时日程按提前量
    const reminderMinutes = rowLead === null ? -1 : allDay ? 540 : rowLead;
    byTask.set(row.task.id, {
      taskId: row.task.id,
      payload: {
        title: row.task.title, notes: row.task.description || '',
        start: `${date}T${allDay ? '00:00' : time}:00`,
        end: allDay ? `${date}T23:59:00` : `${date}T${addMinutes(time, 60)}:00`,
        allDay, reminderMinutes,
      },
    });
  }
  const { updates } = planCalendarSync([...byTask.values()], ledger);
  if (!updates.length) return;
  try {
    const { granted } = await CalendarPlugin.requestPermissions();
    if (!granted) return;
    for (const item of updates) {
      const options = { ...item.payload, taskId: item.taskId, eventId: item.eventId, legacyTitle: item.legacyTitle };
      // 已有事件按内容覆盖（含日历提醒）；找不到才新建，避免改期后日历里留下旧事件
      const result = await CalendarPlugin.updateEvent(options);
      const eventId = result.updated ? result.id : (await CalendarPlugin.createEvent({ ...item.payload, taskId: item.taskId })).id;
      ledger[item.taskId] = { id: eventId, signature: calendarSignature(item.payload) };
      saveLedger(ledger); // 逐条记账，避免中途失败或并发重写
    }
  } catch (error) { console.warn('[mobile] 同步系统日历失败', error); }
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
// 改期后要让本地通知与系统日历提醒尽快跟上，缩短合并窗口
const debouncedRefresh = () => { clearTimeout(timer); timer = setTimeout(() => { void runBridge(); }, 1500); };

export function initMobileBridge() {
  if (initialized || !isNative()) return;
  initialized = true;
  listenForegroundNotifications();
  void runBridge();
  window.addEventListener('diary-plan-mutated', debouncedRefresh);
  window.addEventListener('diary-account-change', debouncedRefresh);
  window.addEventListener(REMINDER_CHANGED_EVENT, debouncedRefresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') debouncedRefresh(); });
  setInterval(debouncedRefresh, 10 * 60000);
}

/* ── 浏览器端：到点时弹应用内提醒；已授权时另发系统通知（手机通知栏可见） ── */
let webInitialized = false, webTimer: ReturnType<typeof setTimeout> | undefined;

const WEB_NOTIFY_KEY = 'diary.webNotify';

/** 浏览器系统通知权限：首次由用户手势触发申请 */
export async function requestWebNotifyPermission(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    try { localStorage.setItem(WEB_NOTIFY_KEY, result); } catch { /* 忽略 */ }
    return result === 'granted' ? 'granted' : 'denied';
  } catch { return 'denied'; }
}

const webNotify = (title: string, body: string, tag?: string) => {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try { new Notification(title, { body, tag, renotify: true } as NotificationOptions); } catch { /* 忽略 */ }
};

export async function refreshWebReminders() {
  if (isNative()) return;
  const today = planClock().date;
  let rows: ActionRow[];
  try { rows = (await api.schedule(today, shift(today, 2))).tasks; } catch { return; }
  for (const reminder of dueReminders(rows)) {
    webNotify(`日程提醒 · ${reminder.date}${reminder.time ? ' ' + reminder.time : ''}`, reminder.title, reminder.key);
    dispatchFired(reminder);
  }
}

export function initWebReminders() {
  if (webInitialized || isNative()) return;
  webInitialized = true;
  void refreshWebReminders();
  const refresh = () => { clearTimeout(webTimer); webTimer = setTimeout(() => { void refreshWebReminders(); }, 3000); };
  window.addEventListener('diary-plan-mutated', refresh);
  window.addEventListener(REMINDER_CHANGED_EVENT, refresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  setInterval(refresh, 60000);
}

/* ── 提醒自检：供设置面板验证系统通知链路 ── */

export type ReminderDiagnostics = { native: boolean; permission: string; channels: string[]; pending: number; webPermission?: string };

/** 当前提醒链路状态：原生查权限/渠道/待发数量，浏览器查 Notification 权限 */
export async function reminderDiagnostics(): Promise<ReminderDiagnostics> {
  const result: ReminderDiagnostics = { native: isNative(), permission: 'unknown', channels: [], pending: 0 };
  try {
    if (isNative()) {
      const permission = await LocalNotifications.checkPermissions();
      result.permission = permission.display;
      result.channels = (await LocalNotifications.listChannels()).channels.map(channel => channel.id);
      const pending = (LocalNotifications as unknown as { getPendingNotifications?: () => Promise<{ notifications: unknown[] }> }).getPendingNotifications;
      if (pending) result.pending = (await pending.call(LocalNotifications)).notifications.length;
    } else if (typeof Notification !== 'undefined') {
      result.webPermission = Notification.permission;
    }
  } catch { /* 忽略 */ }
  return result;
}

/** 排一条 8 秒后的测试通知，验证横幅 / 通知栏 / 锁屏是否可达 */
export async function fireTestReminder(): Promise<string> {
  const title = '测试提醒';
  const body = '如果你看到这条通知，说明系统通知已开通。日程到点也会这样提醒。';
  if (isNative()) {
    const permission = await LocalNotifications.checkPermissions();
    if (permission.display !== 'granted') {
      const requested = await LocalNotifications.requestPermissions();
      if (requested.display !== 'granted') return '通知权限未授予：请在系统设置 → 应用 → 独立日记 → 通知 中允许。';
    }
    await ensureReminderChannel();
    const at = new Date(Date.now() + 8000);
    await LocalNotifications.schedule({ notifications: [{ id: 190001, title, body, schedule: { at, allowWhileIdle: true }, channelId: REMINDER_CHANNEL }] });
    return `已排定测试通知，约 8 秒后（${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}）弹出。请留意横幅与通知栏。`;
  }
  const granted = await requestWebNotifyPermission();
  if (granted === 'unsupported') return '当前环境不支持系统通知（请使用安卓 App 或支持通知的浏览器）。';
  if (granted !== 'granted') return '浏览器通知权限被拒绝：请在浏览器站点设置中允许「通知」。';
  setTimeout(() => webNotify(title, body, 'diary-test'), 8000);
  return '已授权系统通知，8 秒后请留意浏览器/系统的通知横幅。';
}
