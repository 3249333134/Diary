// 离线优先同步引擎：App 永远读写本地 IndexedDB，登录云端且联网时自动双向合并。
// 合并策略：日记按 savedAt 新者胜（冲突时较新一侧覆盖较旧一侧）；设置按「上次同步后谁改过」决定推/拉。
import { type DiaryDocument } from '@diary/contracts';
import { localModeEnabled, serverBaseUrl } from './index';
import { readAll, putRemote, getSetting, setSetting } from './store';

export type SyncUser = { id: number; username: string };
export type SyncStatus = {
  state: 'idle' | 'syncing' | 'ok' | 'offline' | 'logged-out' | 'error';
  at?: string;
  pushed?: number;
  pulled?: number;
  error?: string;
};

const SESSION_KEY = 'diary.sync.user';
const LEDGER_KEY = 'diary.sync.ledger';
const SETTINGS_LEDGER_KEY = 'diary.sync.settingsLedger';
const STATUS_KEY = 'diary.sync.status';
/** 与服务端 /api/export、/api/import 的备份设置键保持一致 */
const BACKUP_KEYS = ['tags', 'shared-tags', 'plan-categories', 'plan-views', 'plan-window-order', 'quick-facts', 'place-parents'];

type LedgerEntry = { localHash: string; serverSavedAt?: string };
type Ledger = Record<string, LedgerEntry>;

let inFlight: Promise<SyncStatus> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
let initialized = false;

/* ── 登录会话 ── */

export function syncUser(): SyncUser | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const user = raw ? JSON.parse(raw) as SyncUser : null;
    return user && user.id ? user : null;
  } catch { return null; }
}

function setSession(user: SyncUser | null) {
  try {
    if (user) localStorage.setItem(SESSION_KEY, JSON.stringify(user));
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* ignore */ }
}

/** 探测云端会话（Cookie）。离线时保留上次已知身份。 */
export async function probeSession(): Promise<SyncUser | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return syncUser();
  try {
    const res = await fetch(serverBaseUrl() + '/api/auth/me', { credentials: 'include' });
    if (!res.ok) { setSession(null); return null; }
    const user = await res.json() as SyncUser;
    setSession(user);
    return user;
  } catch {
    return syncUser();
  }
}

export async function logoutCloud(): Promise<void> {
  try { await fetch(serverBaseUrl() + '/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignore */ }
  setSession(null);
}

/* ── 状态广播 ── */

function readStatus(): SyncStatus {
  try { return JSON.parse(localStorage.getItem(STATUS_KEY) || '') as SyncStatus; } catch { return { state: 'idle' }; }
}

function writeStatus(status: SyncStatus) {
  try { localStorage.setItem(STATUS_KEY, JSON.stringify(status)); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent('diary-sync-status', { detail: status })); } catch { /* ignore */ }
}

export function lastSyncStatus(): SyncStatus {
  return readStatus();
}

/* ── 工具 ── */

/** 规范化 JSON（键排序），保证同内容不同键序得到相同哈希 */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
}

function hashOf(value: unknown): string {
  const text = canonical(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16) + ':' + text.length.toString(36);
}

function readLedger(): Ledger {
  try { return JSON.parse(localStorage.getItem(LEDGER_KEY) || '{}') as Ledger; } catch { return {}; }
}

function writeLedger(ledger: Ledger) {
  try { localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger)); } catch { /* ignore */ }
}

function readSettingsLedger(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(SETTINGS_LEDGER_KEY) || '{}') as Record<string, string>; } catch { return {}; }
}

function writeSettingsLedger(ledger: Record<string, string>) {
  try { localStorage.setItem(SETTINGS_LEDGER_KEY, JSON.stringify(ledger)); } catch { /* ignore */ }
}

type ServerDiary = { date: string; document: DiaryDocument; version: string; savedAt?: string };

async function serverFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(serverBaseUrl() + path, { ...init, credentials: 'include' });
}

/* ── 同步主流程 ── */

export async function syncNow(reason = 'manual'): Promise<SyncStatus> {
  if (inFlight) return inFlight;
  if (!localModeEnabled()) return { state: 'idle' };
  inFlight = runSync(reason).finally(() => { inFlight = null; });
  return inFlight;
}

async function runSync(reason: string): Promise<SyncStatus> {
  const previous = readStatus();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const status: SyncStatus = { ...previous, state: 'offline' };
    writeStatus(status);
    return status;
  }
  let user: SyncUser | null = null;
  try {
    user = await probeSession();
  } catch { user = syncUser(); }
  if (!user) {
    const status: SyncStatus = { state: 'logged-out', at: previous.at };
    writeStatus(status);
    return status;
  }
  writeStatus({ ...previous, state: 'syncing' });
  try {
    const res = await serverFetch('/api/export');
    if (res.status === 401) { setSession(null); const status: SyncStatus = { state: 'logged-out', at: previous.at }; writeStatus(status); return status; }
    if (!res.ok) throw new Error(`云端响应异常（${res.status}）`);
    const remote = await res.json() as { diaries: ServerDiary[]; settings: Record<string, unknown>; exportedAt?: string };

    const serverByDate = new Map(remote.diaries.map(item => [item.date, item]));
    const localAll = await readAll();
    const localByDate = new Map(localAll.map(item => [item.date, item]));
    const ledger = readLedger();
    const pushPayload: Array<{ date: string; document: DiaryDocument }> = [];
    const pullList: ServerDiary[] = [];
    const dates = new Set<string>([...serverByDate.keys(), ...localByDate.keys()]);

    for (const date of dates) {
      const local = localByDate.get(date);
      const remoteDoc = serverByDate.get(date);
      const localHash = local ? hashOf(local.document) : '';
      const entry = ledger[date];
      const localDirty = !!local && (!entry || entry.localHash !== localHash);
      const serverSavedAt = remoteDoc?.savedAt;
      const serverDirty = !!remoteDoc && (!entry || entry.serverSavedAt !== serverSavedAt);

      if (local && !remoteDoc) {
        // 只在本地：待上传
        pushPayload.push({ date, document: local.document });
      } else if (remoteDoc && !local) {
        // 只在云端：待下载
        pullList.push(remoteDoc);
      } else if (local && remoteDoc) {
        if (localDirty && !serverDirty) pushPayload.push({ date, document: local.document });
        else if (serverDirty && !localDirty) pullList.push(remoteDoc);
        else if (localDirty && serverDirty) {
          // 两边都改过：新者胜
          const localAt = local.savedAt || '';
          const remoteAt = serverSavedAt || '';
          if (localAt >= remoteAt) pushPayload.push({ date, document: local.document });
          else pullList.push(remoteDoc);
        }
        // 都没变：跳过
      }
    }

    // 设置合并：按「上次同步后谁改过」决定推/拉，两边都改过时云端胜
    const settingsLedger = readSettingsLedger();
    const pushSettings: Record<string, unknown> = {};
    const nextSettingsLedger: Record<string, string> = { ...settingsLedger };
    for (const key of BACKUP_KEYS) {
      const localValue = await getSetting<unknown>(key, undefined);
      const serverValue = remote.settings?.[key];
      if (localValue === undefined && serverValue == null) continue;
      const localHash = localValue === undefined ? '' : hashOf(localValue);
      const serverHash = serverValue == null ? '' : hashOf(serverValue);
      const lastHash = settingsLedger[key] || '';
      const localDirty = localValue !== undefined && localHash !== lastHash;
      const serverDirty = serverValue != null && serverHash !== lastHash;
      if (localDirty && (!serverDirty || lastHash === '')) {
        // 本地改过（或首次同步）：推本地
        pushSettings[key] = localValue;
        nextSettingsLedger[key] = localHash;
      } else if (serverValue != null && serverDirty) {
        // 云端改过（或两边都改过时云端胜）：拉云端
        await setSetting(key, serverValue);
        nextSettingsLedger[key] = serverHash;
      } else if (localValue !== undefined) {
        nextSettingsLedger[key] = localHash;
      } else {
        delete nextSettingsLedger[key];
      }
    }

    // 推送（一次 import 批量 upsert）
    let pushed = 0;
    const pushedSavedAt = new Map<string, string>();
    if (pushPayload.length || Object.keys(pushSettings).length) {
      const pushRes = await serverFetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ diaries: pushPayload, settings: pushSettings })
      });
      if (!pushRes.ok) throw new Error(`上传失败（${pushRes.status}）`);
      const pushJson = await pushRes.json() as { results?: Array<{ date: string; savedAt: string }> };
      pushed = pushPayload.length;
      for (const item of pushJson.results || []) pushedSavedAt.set(item.date, item.savedAt);
    }

    // 下载落库
    let pulled = 0;
    for (const item of pullList) {
      await putRemote(item.date, item.document, item.savedAt);
      pulled++;
    }

    // 更新台账：推送过的日期以服务器返回的 savedAt 为准
    for (const item of pushPayload) {
      ledger[item.date] = { localHash: hashOf(item.document), serverSavedAt: pushedSavedAt.get(item.date) };
    }
    for (const item of pullList) {
      ledger[item.date] = { localHash: hashOf(item.document), serverSavedAt: item.savedAt };
    }
    writeLedger(ledger);
    writeSettingsLedger(nextSettingsLedger);

    const status: SyncStatus = { state: 'ok', at: new Date().toISOString(), pushed, pulled };
    writeStatus(status);
    try { window.dispatchEvent(new CustomEvent('diary-synced', { detail: { pushed, pulled, reason } })); } catch { /* ignore */ }
    return status;
  } catch (error) {
    const status: SyncStatus = { ...previous, state: 'error', error: error instanceof Error ? error.message : '同步失败' };
    writeStatus(status);
    return status;
  }
}

/* ── 触发器 ── */

function scheduleSync(delay = 4000) {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { void syncNow('debounced'); }, delay);
}

/** 在应用挂载时调用：注册网络恢复/数据变化/定时/回前台等触发器 */
export function initSync() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('online', () => { void syncNow('online'); });
  window.addEventListener('diary-local-changed', () => scheduleSync());
  window.addEventListener('diary-plan-mutated', () => scheduleSync());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow('visible'); });
  window.setInterval(() => { void syncNow('interval'); }, 4 * 60 * 1000);
  window.setTimeout(() => { void syncNow('boot'); }, 2000);
  void probeSession();
}
