// 本地存储层：整篇 DiaryDocument 是唯一事实源（与服务端 markdown 存储同构），
// version 用稳定哈希代替服务端的 sha256(markdown)，语义一致：内容变则变、内容同则同。
import { emptyDiary, projectEntries, type DiaryDocument, type DiaryResponse } from '@diary/contracts';
import { assertDate } from './date';
import { conflict } from './errors';
import { stableHash } from './hash';

const DB_NAME = 'diary-local';
const DB_VERSION = 1;
const DOCS = 'diaries';
const SETTINGS = 'settings';
const ASSETS = 'assets';

type StoredDiary = { date: string; document: DiaryDocument; version: string; savedAt: string };

let connection: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: 'date' });
      if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('本地数据库打开失败'));
  });
  return connection;
}

async function run<T>(store: string, mode: IDBTransactionMode, task: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = task(transaction.objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('本地数据库操作失败'));
  });
}

const snapshot = <T>(value: T): T => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)) as T);

/** 本地数据变化通知（供同步引擎防抖上传）；同步引擎自身的写入不派发。 */
export function notifyLocalChange() {
  try { window.dispatchEvent(new CustomEvent('diary-local-changed')); } catch { /* ignore */ }
}

export const versionOf = (document: DiaryDocument) => stableHash(JSON.stringify(document));

export async function readStored(date: string): Promise<StoredDiary | undefined> {
  return run<StoredDiary | undefined>(DOCS, 'readonly', store => store.get(date) as IDBRequest<StoredDiary | undefined>);
}

export async function readDocument(date: string): Promise<DiaryResponse> {
  assertDate(date);
  const stored = await readStored(date);
  if (!stored) return { document: emptyDiary(date), version: '0', exists: false };
  return { document: snapshot(projectEntries(stored.document)), version: stored.version, exists: true };
}

/** 保存整篇日记：版本不一致抛 409（携带 current 供前端合并提示）。 */
export async function writeDocument(date: string, document: DiaryDocument, expected?: string): Promise<DiaryResponse> {
  assertDate(date);
  if (document.date !== date) throw conflict('路径日期与日记日期不一致');
  const stored = await readStored(date);
  const current = stored ? { document: snapshot(projectEntries(stored.document)), version: stored.version, exists: true } : { document: emptyDiary(date), version: '0', exists: false };
  if (expected !== undefined && expected !== current.version) {
    throw conflict('日记已在其他位置修改', { code: 'VERSION_CONFLICT', current });
  }
  const normalized = projectEntries(snapshot(document));
  const record: StoredDiary = { date, document: normalized, version: versionOf(normalized), savedAt: new Date().toISOString() };
  await run(DOCS, 'readwrite', store => store.put(record) as IDBRequest<IDBValidKey>);
  notifyLocalChange();
  return { document: snapshot(projectEntries(record.document)), version: record.version, exists: true, savedAt: record.savedAt };
}

export async function removeDocument(date: string) {
  await run(DOCS, 'readwrite', store => store.delete(date) as IDBRequest<undefined>);
  notifyLocalChange();
}

/** 同步引擎专用：把云端文档原样落库（不触发本地变更事件，避免同步自触发）。 */
export async function putRemote(date: string, document: DiaryDocument, savedAt?: string): Promise<StoredDiary> {
  assertDate(date);
  const normalized = projectEntries(snapshot(document));
  normalized.date = date;
  const record: StoredDiary = { date, document: normalized, version: versionOf(normalized), savedAt: savedAt || new Date().toISOString() };
  await run(DOCS, 'readwrite', store => store.put(record) as IDBRequest<IDBValidKey>);
  return { ...record, document: snapshot(projectEntries(record.document)) };
}

export async function listDates(from?: string, to?: string): Promise<string[]> {
  const all = await run<StoredDiary[]>(DOCS, 'readonly', store => store.getAll() as IDBRequest<StoredDiary[]>);
  return all
    .map(item => item.date)
    .filter(date => (!from || date >= from) && (!to || date <= to))
    .sort((a, b) => a.localeCompare(b));
}

export async function readAll(): Promise<Array<{ date: string; document: DiaryDocument; version: string; savedAt: string }>> {
  const all = await run<StoredDiary[]>(DOCS, 'readonly', store => store.getAll() as IDBRequest<StoredDiary[]>);
  return all.sort((a, b) => a.date.localeCompare(b.date)).map(item => ({ date: item.date, document: snapshot(projectEntries(item.document)), version: item.version, savedAt: item.savedAt }));
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await run<{ key: string; value: T } | undefined>(SETTINGS, 'readonly', store => store.get(key) as IDBRequest<{ key: string; value: T } | undefined>);
  return row ? snapshot(row.value) : fallback;
}

export async function setSetting<T>(key: string, value: T): Promise<T> {
  await run(SETTINGS, 'readwrite', store => store.put({ key, value: snapshot(value) }) as IDBRequest<IDBValidKey>);
  notifyLocalChange();
  return snapshot(value);
}

export async function putAsset(id: string, blob: Blob, meta: { name: string; mime: string }) {
  await run(ASSETS, 'readwrite', store => store.put({ id, blob, ...meta }) as IDBRequest<IDBValidKey>);
}

export async function readAsset(id: string): Promise<{ blob: Blob; name: string; mime: string } | undefined> {
  return run(ASSETS, 'readwrite', store => store.get(id) as IDBRequest<{ blob: Blob; name: string; mime: string } | undefined>);
}

export async function clearAll() {
  await run(DOCS, 'readwrite', store => store.clear() as IDBRequest<undefined>);
  await run(SETTINGS, 'readwrite', store => store.clear() as IDBRequest<undefined>);
  await run(ASSETS, 'readwrite', store => store.clear() as IDBRequest<undefined>);
}
