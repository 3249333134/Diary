// 本地优先数据层：App（原生壳）永远读写本地 IndexedDB，联网登录后由同步引擎自动与云端合并；
// 浏览器默认直连服务端（同源），可用 ?storage=local / ?storage=server 临时切换并记忆。
import { Capacitor } from '@capacitor/core';
import { LocalHttpError } from './errors';
import { handleLocal } from './handlers';
import { syncUser } from './sync';

const FLAG = 'diary-storage';

export function localModeEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  // 原生 App 一律本地优先（离线可用，登录后自动同步）；历史的 server 标记作废
  if (Capacitor.isNativePlatform()) return true;
  try {
    const requested = new URLSearchParams(window.location.search).get('storage');
    if (requested === 'local' || requested === 'server') window.localStorage.setItem(FLAG, requested);
    return window.localStorage.getItem(FLAG) === 'local';
  } catch {
    return false;
  }
}

export async function localRequest(path: string, init?: RequestInit): Promise<unknown> {
  return handleLocal(path, init);
}

/* ── 云端同步 ── */
// 云端服务器地址（可在 localStorage 覆盖，便于换域名或端口）
const SERVER_KEY = 'diary.server.base';
export const DEFAULT_SERVER = 'https://47.115.220.98:3399';

export function serverBaseUrl(): string {
  try { return localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER; } catch { return DEFAULT_SERVER; }
}

/** 云端接口地址：浏览器直接访问服务器时用同源相对路径；App 内（localhost 壳）拼绝对地址。 */
export function resolveApiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  try {
    if (window.location.origin === serverBaseUrl()) return path;
  } catch { /* ignore */ }
  return serverBaseUrl() + path;
}

export function storageMode(): 'local' | 'server' {
  return localModeEnabled() ? 'local' : 'server';
}

export function setStorageMode(mode: 'local' | 'server'): void {
  try { localStorage.setItem(FLAG, mode); } catch { /* ignore */ }
}

/** 登录云端后，社交/共同窗口类请求在线时直连云端（好友数据只在服务器上） */
export function socialViaServer(): boolean {
  return localModeEnabled() && !!syncUser() && (typeof navigator === 'undefined' || navigator.onLine !== false);
}/** 云端绝对地址请求（带 Cookie）；失败时抛出带提示的错误 */
export async function serverRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(serverBaseUrl() + path, { ...init, credentials: 'include' });
  if (!response.ok) {
    let message = `请求失败（${response.status}）`;
    try { const body = await response.json() as { error?: string }; if (body.error) message = body.error; } catch { /* ignore */ }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export { syncNow, syncUser, probeSession, logoutCloud, initSync, lastSyncStatus } from './sync';
export type { SyncStatus, SyncUser } from './sync';
export { LocalHttpError };

// 仅供自动化测试/QA 使用：本地模式下暴露接口句柄
if (typeof window !== 'undefined' && localModeEnabled()) {
  (window as unknown as Record<string, unknown>).__diaryLocalApi = handleLocal;
}
