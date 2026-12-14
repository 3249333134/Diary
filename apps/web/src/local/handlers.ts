// 本地接口层：在 WebView 内实现与 apps/api 等价的 REST 语义（单用户、无社交/无云 AI）。
// 事实源是 DiaryDocument；日程行、搜索、实体索引都按其实时计算，与服务端一致。
import {
  appendCapture,
  captureDraftSchema,
  displayScheduleSpan,
  emptyDiary,
  projectEntries,
  resolveRecord,
  spanIntersects,
  todoSchema,
  type CaptureDraft,
  type DiaryDocument,
  type DiaryResponse,
  type EntityRecord,
  type EntityType,
  type QuickFact,
  type RecordRef,
  type ScheduleSpan,
  type SearchResult,
  type TagStore,
  type Todo,
} from '@diary/contracts';
import type { ActionInput, ActionRow } from '../api';
import { addDays, assertDate, nowClock, todayLocal, weekStart } from './date';
import { localCaptureTime } from './captureTime';
import { LocalHttpError, badRequest, conflict, notFound } from './errors';
import { stableHash } from './hash';
import { deriveOccurrence, firstOccurrence, isSeries, occurrenceId, syncSeriesCheckins, taskSpan } from './recurrence';
import * as store from './store';

const KIND_LABEL = { plan: '日程', facts: '记录', learn: '学习', input: '摘录', idea: '灵感' } as const;
const ENTITY_TYPES: EntityType[] = ['person', 'place', 'activity', 'food', 'thing'];
const SEED_TAGS: TagStore = {
  person: ['同事', '朋友', '客户', '家人', '合作伙伴'],
  place: ['公司', '家', '餐厅', '户外', '交通'],
  activity: ['工作', '生活', '运动', '学习', '创作', '休息'],
  food: ['中餐', '西餐', '外卖', '健康', '饮品'],
  thing: ['工具', '产品', '素材', '资源'],
};
const DEFAULT_CATEGORIES = [
  { id: 'work', name: '工作', color: '#7db2df', order: 0 },
  { id: 'personal', name: '个人生活', color: '#c1a183', order: 1 },
];
const normalizeName = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN');
const entityKey = (type: EntityType, name: string) => `${type}|${normalizeName(name)}`;

type Doc = { date: string; document: DiaryDocument; version: string };

const clone = <T>(value: T): T => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)) as T);

/* ── 日记读写 ───────────────────────────────────────────── */

async function allDocs(): Promise<Doc[]> {
  return store.readAll();
}

async function listRows(docs: Doc[]): Promise<ActionRow[]> {
  const byDate = new Map(docs.map(doc => [doc.date, doc.document]));
  const exists = (ref?: RecordRef) => {
    if (!ref) return false;
    const document = byDate.get(ref.date);
    return !!document && resolveRecord(document, ref) !== undefined;
  };
  const rows: ActionRow[] = [];
  for (const doc of docs) {
    for (const task of doc.document.todos) {
      const root = doc.document.todos.find(t => t.id === task.seriesId);
      rows.push({
        span: taskSpan(task, root),
        restorePending: false,
        completionPending: false,
        date: doc.document.date,
        version: doc.version,
        task,
        sourceExists: exists(task.source),
        completionExists: exists(task.completion),
      });
    }
  }
  return rows;
}

function recordRefs(docs: Doc[]): RecordRef[] {
  const refs: RecordRef[] = [];
  for (const doc of docs) {
    for (const event of doc.document.facts.events) {
      refs.push({ date: doc.document.date, kind: 'facts', id: event.id, summary: event.note.slice(0, 2000) });
    }
    for (const kind of ['learn', 'input', 'idea'] as const) {
      for (const entry of doc.document.entries?.[kind] || []) {
        refs.push({ date: doc.document.date, kind, id: entry.id, summary: entry.content.slice(0, 2000) });
      }
    }
  }
  return refs;
}

/* ── 日程投影（含重复期次展开） ───────────────────────────── */

function scheduleRows(docs: Doc[], from: string, to: string): ActionRow[] {
  const rows = docs.flatMap(doc => doc.document.todos.map(task => {
    const root = doc.document.todos.find(t => t.id === task.seriesId);
    return {
      span: taskSpan(task, root),
      restorePending: false,
      completionPending: false,
      date: doc.document.date,
      version: doc.version,
      task,
      sourceExists: false,
      completionExists: false,
    } satisfies ActionRow;
  }));
  const stored = new Map(rows.map(row => [row.task.id, row]));
  const roots = rows.filter(row => isSeries(row.task)).map(row => row.task);
  const result = new Map<string, ActionRow & { span?: ScheduleSpan }>();

  const include = (row: ActionRow, root?: Todo) => {
    const span = taskSpan(row.task, root);
    if (row.task.occurrenceSuppressed) return;
    if (!spanIntersects(row.task, displayScheduleSpan(row.task, span), from, to)) return;
    result.set(row.task.id, { ...row, span });
  };

  for (const row of rows) include(row, roots.find(root => root.id === row.task.seriesId));
  for (const row of rows.filter(item => isSeries(item.task))) {
    const root = row.task;
    const limit = Math.min(400, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1);
    for (let index = 0, date = from; index < limit; index++, date = addDays(date, 1)) {
      const generated = deriveOccurrence(root, date);
      if (generated && date !== root.recurrenceAnchor && !stored.has(generated.id)) {
        include({ ...row, task: generated }, root);
      }
      if (date >= to && !generated) break;
    }
  }
  return [...result.values()].sort((a, b) => `${a.task.dueDate}:${a.task.id}`.localeCompare(`${b.task.dueDate}:${b.task.id}`));
}

/* ── 写操作（对应 POST /api/actions） ─────────────────────── */

function draftFor(completion: CaptureDraft): CaptureDraft {
  return captureDraftSchema.parse({ ...completion }) as CaptureDraft;
}

function automaticDraft(task: Todo, operationId: string): CaptureDraft {
  const entities = task.entities || [];
  const pick = (type: EntityType) => entities.filter(item => item.type === type).map(item => ({ type, name: item.name, tags: item.tags || [] }));
  const remark = [task.description ? `原计划说明：${task.description}` : '', task.startDate ? `原定开始：${task.startDate}${task.startTime ? ` ${task.startTime}` : ''}` : ''].filter(Boolean).join('\n');
  return captureDraftSchema.parse({
    id: operationId,
    kind: 'facts',
    date: todayLocal(),
    time: nowClock(),
    content: `完成计划：${task.title}`,
    description: remark,
    tags: task.tags || [],
    entities: { people: pick('person'), places: pick('place'), activities: pick('activity'), foods: pick('food') },
  });
}

async function changeAction(input: ActionInput) {
  const { mode, date, version, task, operationId } = input;
  assertDate(date);
  const current = await store.readDocument(date);
  const document = current.document;
  const todos = document.todos;
  let existing = todos.find(item => item.id === task.id);

  if (!existing && mode !== 'create' && task.seriesId && task.occurrenceDate) {
    if (version !== current.version) throw conflict('日程已变化，请刷新后重试。');
    const root = todos.find(item => item.id === task.seriesId);
    const occurrence = root ? deriveOccurrence(root, task.occurrenceDate) : null;
    if (!occurrence || occurrence.id !== task.id) throw conflict('这期日程已变更或停止，请刷新。');
    existing = occurrence;
    todos.push(existing);
  }

  const nextStatus = input.nextStatus;
  const restoring = mode === 'restore' || (mode === 'status' && (nextStatus === 'todo' || nextStatus === 'doing'));
  if (mode === 'create' && existing) return { diary: current };
  if (mode === 'complete' && existing?.done && existing.operationId === operationId) return { diary: current };
  if (existing?.done && existing.completion && (input.automaticRecord || (mode === 'status' && nextStatus === 'done'))) return { diary: current };
  if (version !== current.version) throw conflict('待办所在日记已修改，请重新加载后重试；输入仍保留。', { code: 'VERSION_CONFLICT' });
  if (mode !== 'create' && !existing) throw conflict('待办已被删除，不能继续修改。');

  const completion = input.completionRecord ?? (input.fact
    ? captureDraftSchema.parse({ id: operationId, kind: 'facts', date: input.fact.date, time: input.fact.time, content: input.fact.note, description: input.fact.remark })
    : undefined);

  const saveTarget = async (targetDate: string, nextDocument: DiaryDocument, expected: string) => {
    if (targetDate === date) return store.writeDocument(date, nextDocument, expected);
    await store.writeDocument(targetDate, nextDocument, expected);
    return undefined;
  };

  let saved: DiaryResponse | undefined;

  if (existing && restoring && existing.completion?.kind === 'facts') {
    const targetDate = existing.completion.date;
    const target = targetDate === date ? { document, version: current.version } : await store.readDocument(targetDate);
    target.document.facts.events = target.document.facts.events.filter(event => event.id !== existing!.completion!.id);
    Object.assign(existing, { done: false, status: nextStatus === 'doing' ? 'doing' : 'todo', deletedAt: undefined, completedAt: undefined, completion: undefined, operationId: undefined });
    syncSeriesCheckins(document);
    saved = await saveTarget(targetDate, target.document, target.version);
  } else if (existing && ((mode === 'complete' && input.automaticRecord) || (mode === 'status' && nextStatus === 'done'))) {
    if (existing.deletedAt || existing.status === 'cancelled') throw conflict('请先恢复此计划，再完成。');
    const draft = automaticDraft(existing, operationId);
    const target = draft.date === date ? { document, version: current.version } : await store.readDocument(draft.date);
    const reference: RecordRef = { date, kind: 'todo', id: existing.id, summary: existing.title };
    target.document = appendCapture(target.document, draft, reference);
    Object.assign(existing, {
      done: true,
      status: 'done',
      completedAt: new Date().toISOString(),
      completion: { date: draft.date, kind: 'facts', id: draft.id, summary: draft.content.slice(0, 2000) },
      operationId: draft.id,
    });
    syncSeriesCheckins(document);
    saved = await saveTarget(draft.date, target.document, target.version);
  } else if (mode === 'create') {
    const prepared = todoSchema.parse({ ...task });
    if (prepared.dueDate && prepared.repeat && ['daily', 'weekly', 'monthly'].includes(prepared.repeat.type)) {
      prepared.dueDate = firstOccurrence(prepared.dueDate, prepared.repeat);
      prepared.recurrenceAnchor = prepared.dueDate;
      prepared.seriesTemplate = todoSchema.parse(prepared);
    }
    if (prepared.source) {
      if (input.sourceVersion && input.sourceVersion !== version) throw conflict('来源记录已变化，请重新选择来源。');
      const sourceDoc = prepared.source.date === date ? document : (await store.readDocument(prepared.source.date)).document;
      if (resolveRecord(sourceDoc, prepared.source) === undefined) throw conflict('来源记录已不存在，请重新选择来源。');
    }
    todos.push({
      ...prepared,
      done: false,
      status: prepared.status || 'todo',
      completion: undefined,
      completedAt: undefined,
      operationId: undefined,
      deletedAt: undefined,
      createdAt: new Date().toISOString(),
    });
  } else if (existing && mode === 'update') {
    const whitelist = ['title', 'time', 'plannedDate', 'description', 'subtasks', 'priority', 'dueDate', 'dueTime', 'list', 'tags', 'repeat', 'attachments', 'entities', 'category', 'important', 'urgent', 'startDate', 'startTime', 'checkinEnabled', 'reminderLead', 'reminderCount'] as const;
    for (const key of whitelist) {
      if (key in task) (existing as unknown as Record<string, unknown>)[key] = clone((task as unknown as Record<string, unknown>)[key]);
    }
    if (!existing.recurrenceAnchor && existing.dueDate && existing.repeat && ['daily', 'weekly', 'monthly'].includes(existing.repeat.type)) {
      existing.dueDate = firstOccurrence(existing.dueDate, existing.repeat);
      existing.recurrenceAnchor = existing.dueDate;
      existing.seriesTemplate = todoSchema.parse(existing);
    }
  } else if (existing && mode === 'delete') {
    existing.deletedAt = new Date().toISOString();
  } else if (existing && mode === 'purge') {
    if (existing.seriesId) {
      Object.assign(existing, { status: 'cancelled', deletedAt: new Date().toISOString(), occurrenceSuppressed: true });
    } else {
      const removed = new Set([existing.id, ...todos.filter(item => item.seriesId === existing!.id).map(item => item.id)]);
      document.todos = todos.filter(item => !removed.has(item.id));
    }
  } else if (existing && mode === 'status') {
    existing.status = nextStatus || 'todo';
    existing.done = existing.status === 'done';
    existing.completedAt = undefined;
  } else if (existing && mode === 'restore') {
    existing.deletedAt = undefined;
    existing.done = false;
    existing.status = 'todo';
    existing.completedAt = undefined;
  } else if (existing && mode === 'complete') {
    if (completion) {
      if (existing.completion) throw conflict('已有完成记录，请查看原日记；可选择仅完成。');
      assertDate(completion.date);
      const target = completion.date === date ? { document, version: current.version } : await store.readDocument(completion.date);
      const draft = draftFor(completion);
      target.document = appendCapture(target.document, draft, { date, kind: 'todo', id: existing.id, summary: existing.title });
      existing.completion = { date: completion.date, kind: completion.kind as 'facts' | 'learn' | 'input' | 'idea', id: completion.id, summary: completion.content.slice(0, 2000) };
      await saveTarget(completion.date, target.document, target.version);
    }
    Object.assign(existing, { done: true, status: 'done', completedAt: new Date().toISOString(), operationId });
  }

  syncSeriesCheckins(document);
  return { diary: saved ?? await store.writeDocument(date, document, current.version) };
}

function changeSeries(input: { date: string; version: string; task: Todo; from: string; stop: boolean }) {
  return store.readDocument(input.date).then(async current => {
    if (current.version !== input.version) throw conflict('日程已变化，请刷新后重试。');
    const root = current.document.todos.find(item => item.id === input.task.id);
    if (!root) throw conflict('系列已不存在，请刷新页面。');
    root.seriesChanges = [...(root.seriesChanges || []), { from: input.from, stop: input.stop, template: todoSchema.parse(input.task) }];
    root.repeat = input.task.repeat ?? root.repeat;
    root.title = input.task.title;
    return { diary: await store.writeDocument(input.date, current.document, current.version) };
  });
}

/* ── 搜索 ─────────────────────────────────────────────────── */

function searchItems(docs: Doc[], query: string, scope: 'all' | 'todo' | 'diary'): SearchResult[] {
  const terms = query.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
    .map(token => token.startsWith('#') ? token.slice(1) : token)
    .filter(Boolean);
  if (!terms.length) return [];
  const hits = (body: string) => terms.every(term => body.includes(term));
  const results: SearchResult[] = [];
  const excerptOf = (text: string) => {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > 180 ? `${flat.slice(0, 180)}…` : flat;
  };

  for (const doc of docs) {
    const date = doc.document.date;
    if (scope !== 'todo') {
      const dayInfo = [doc.document.facts.note, doc.document.weather, doc.document.sleep, doc.document.mood].filter(Boolean).join(' · ');
      if (dayInfo && hits(dayInfo.toLowerCase())) {
        results.push({ ref: { date, kind: 'facts', id: 'day-information', summary: dayInfo.slice(0, 2000) }, title: `${date} 信息与备注`, excerpt: excerptOf(dayInfo), date, tags: [], people: [], information: true });
      }
      for (const event of doc.document.facts.events) {
        const body = [event.note, event.remark, event.time, event.location?.name, ...[...event.people, ...event.places, ...event.activities, ...event.foods].flatMap(item => [item.name, ...item.tags])].filter(Boolean).join(' ').toLowerCase();
        if (hits(body)) {
          results.push({ ref: { date, kind: 'facts', id: event.id, summary: event.note.slice(0, 2000) }, title: event.note.slice(0, 200) || '事件记录', excerpt: excerptOf(event.remark || event.note), date, tags: event.tags || [], people: event.people.map(person => person.name) });
        }
      }
      for (const kind of ['learn', 'input', 'idea'] as const) {
        for (const entry of doc.document.entries?.[kind] || []) {
          const body = [entry.content, entry.time, ...entry.tags, ...entry.sources.flatMap(source => [source.name, ...source.tags])].filter(Boolean).join(' ').toLowerCase();
          if (hits(body)) {
            results.push({ ref: { date, kind, id: entry.id, summary: entry.content.slice(0, 2000) }, title: entry.content.split('\n')[0].slice(0, 200), excerpt: excerptOf(entry.content), date, tags: entry.tags, people: entry.sources.filter(source => source.type === 'person').map(source => source.name) });
          }
        }
      }
    }
    if (scope !== 'diary') {
      for (const task of doc.document.todos) {
        if (task.deletedAt || task.occurrenceSuppressed) continue;
        const body = [task.title, task.description, ...(task.subtasks || []).map(subtask => subtask.title), task.list, task.startDate, task.startTime, task.dueDate, task.dueTime, ...(task.tags || []), ...(task.entities || []).flatMap(item => [item.name, ...item.tags])].filter(Boolean).join(' ').toLowerCase();
        if (!hits(body)) continue;
        results.push({
          ref: { date, kind: 'todo', id: task.id, summary: task.title.slice(0, 2000) },
          title: task.title,
          excerpt: excerptOf(task.description || task.title),
          date: task.dueDate || task.plannedDate || date,
          tags: task.tags || [],
          people: (task.entities || []).filter(item => item.type === 'person').map(item => item.name),
          row: { date, version: doc.version, task, span: taskSpan(task, doc.document.todos.find(item => item.id === task.seriesId)), sourceExists: false, completionExists: false },
        });
      }
    }
  }
  return results.sort((a, b) => b.date.localeCompare(a.date) || a.ref.id.localeCompare(b.ref.id));
}

/* ── 实体与标签 ───────────────────────────────────────────── */

function entityIndex(docs: Doc[]): EntityRecord[] {
  const index = new Map<string, EntityRecord>();
  const touch = (type: EntityType, name: string, date: string, tags: string[]) => {
    const key = entityKey(type, name);
    const record = index.get(key) || { key, type, name, tags: [], mentions: [], eventRelations: [], dayRelations: [] };
    if (!record.mentions.includes(date)) record.mentions.push(date);
    for (const tag of tags) if (tag && !record.tags.includes(tag)) record.tags.push(tag);
    index.set(key, record);
  };
  for (const doc of docs) {
    const date = doc.document.date;
    for (const event of doc.document.facts.events) {
      for (const entity of [...event.people, ...event.places, ...event.activities, ...event.foods]) touch(entity.type, entity.name, date, entity.tags || []);
    }
    for (const kind of ['learn', 'input', 'idea'] as const) {
      for (const entry of doc.document.entries?.[kind] || []) {
        for (const source of entry.sources) touch(source.type, source.name, date, source.tags || []);
      }
    }
    for (const source of doc.document.learn.sources) touch(source.type, source.name, date, source.tags || []);
    for (const source of doc.document.input.names) touch(source.type, source.name, date, source.tags || []);
    for (const tag of doc.document.idea.tags) touch('thing', tag, date, []);
  }
  return [...index.values()].map(record => ({ ...record, mentions: [...record.mentions].sort() }));
}

async function tagStore(docs: Doc[]): Promise<TagStore> {
  const saved = await store.getSetting<Partial<TagStore>>('tags', {});
  const tags = {} as TagStore;
  const index = entityIndex(docs);
  for (const type of ENTITY_TYPES) {
    const inferred = index.filter(record => record.type === type).flatMap(record => record.tags);
    tags[type] = [...new Set([...(saved[type] || []), ...SEED_TAGS[type], ...inferred])].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }
  return tags;
}

async function tagLibrary(docs: Doc[]): Promise<string[]> {
  const shared = await store.getSetting<string[]>('shared-tags', []);
  const fromTasks = docs.flatMap(doc => doc.document.todos.flatMap(task => task.tags || []));
  const fromEvents = docs.flatMap(doc => doc.document.facts.events.flatMap(event => [...(event.tags || []), ...[...event.people, ...event.places, ...event.activities, ...event.foods].flatMap(item => item.tags || [])]));
  const fromEntries = docs.flatMap(doc => (['learn', 'input', 'idea'] as const).flatMap(kind => (doc.document.entries?.[kind] || []).flatMap(entry => [...entry.tags, ...entry.sources.flatMap(source => source.tags || [])])));
  return [...new Set([...shared, ...fromTasks, ...fromEvents, ...fromEntries].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/* ── 计划类别 / 视图 ─────────────────────────────────────── */

async function planCategories() {
  const saved = await store.getSetting<Array<{ id: string; name: string; color: string; order: number }>>('plan-categories', []);
  const custom = saved.filter(item => !DEFAULT_CATEGORIES.some(entry => entry.id === item.id));
  return [...DEFAULT_CATEGORIES, ...custom].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/* ── 请求分发 ─────────────────────────────────────────────── */

export type LocalUser = { id: number; username: string };
const LOCAL_USER: LocalUser = { id: 1, username: '本地' };

export async function handleLocal(path: string, init?: RequestInit): Promise<unknown> {
  const url = new URL(path, 'http://local');
  const method = (init?.method || 'GET').toUpperCase();
  const route = url.pathname.replace(/^\/api\//, '');
  const params = url.searchParams;
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, never> : undefined;

  // auth
  if (route === 'auth/me' || route === 'auth/login' || route === 'auth/register') return LOCAL_USER;
  if (route === 'auth/logout') return { ok: true };

  // 日程与日记
  if (route === 'actions' && method === 'GET') {
    const docs = await allDocs();
    return { tasks: await listRows(docs), records: recordRefs(docs) };
  }
  if (route === 'actions' && method === 'POST') return changeAction(body as unknown as ActionInput);
  if (route === 'schedule' && method === 'GET') {
    const from = assertDate(params.get('from') || '');
    const to = assertDate(params.get('to') || '');
    const cursor = params.get('cursor');
    const docs = await allDocs();
    const rows = scheduleRows(docs, from, to);
    const after = cursor ? rows.filter(row => `${row.task.dueDate}:${row.task.id}` > cursor) : rows;
    const tasks = after.slice(0, 200);
    const last = tasks[tasks.length - 1];
    return { tasks, nextCursor: after.length > 200 && last ? `${last.task.dueDate}:${last.task.id}` : undefined, from, to };
  }
  if (route === 'schedule/series' && method === 'POST') return changeSeries(body as never);
  if (route === 'diaries' && method === 'GET') {
    const from = params.get('from') || undefined;
    const to = params.get('to') || undefined;
    if (from) assertDate(from);
    if (to) assertDate(to);
    return { dates: await store.listDates(from, to) };
  }
  const diaryMatch = route.match(/^diaries\/(\d{4}-\d{2}-\d{2})$/);
  if (diaryMatch) {
    const date = assertDate(diaryMatch[1]);
    if (method === 'GET') return store.readDocument(date);
    if (method === 'PUT') {
      const headers = new Headers(init?.headers);
      if (headers.get('x-diary-record-version') !== '2') throw badRequest('日记结构已升级，请刷新页面后再保存，避免丢失关联。');
      const expected = (headers.get('if-match') || '').replace(/^W\//, '').replace(/"/g, '');
      if (!expected) throw badRequest('保存前需要日记版本');
      const document = body as unknown as DiaryDocument;
      let parsed: DiaryDocument;
      try {
        parsed = projectEntries(document);
      } catch {
        throw badRequest('日记内容格式不正确');
      }
      const current = await store.readDocument(date);
      for (const task of parsed.todos) {
        const previous = current.document.todos.find(item => item.id === task.id);
        task.createdAt = previous?.createdAt || (previous ? '' : new Date().toISOString());
      }
      return store.writeDocument(date, parsed, expected);
    }
  }
  if (route === 'weeks' && method === 'GET') {
    const date = assertDate(params.get('date') || todayLocal());
    const start = weekStart(date);
    const end = addDays(start, 6);
    const dates = await store.listDates(start, end);
    const entries = await Promise.all(dates.map(async item => ({ date: item, document: (await store.readDocument(item)).document })));
    return { start, end, entries };
  }
  if (route === 'obsidian' && method === 'GET') return { uri: '' };

  // 搜索与索引
  if (route === 'search' && method === 'GET') {
    const query = params.get('q') || '';
    const scope = (params.get('scope') || 'all') as 'all' | 'todo' | 'diary';
    const offset = Number(params.get('offset') || 0);
    const limit = Math.min(100, Number(params.get('limit') || 100));
    const items = searchItems(await allDocs(), query, scope);
    return { items: items.slice(offset, offset + limit), total: items.length, ...(offset + limit < items.length ? { nextOffset: offset + limit } : {}) };
  }
  if (route === 'entities' && method === 'GET') {
    const query = (params.get('q') || '').toLowerCase();
    const type = params.get('type') as EntityType | null;
    const limit = Math.min(500, Number(params.get('limit') || 100));
    const entities = entityIndex(await allDocs())
      .filter(record => (!type || record.type === type) && (!query || record.name.toLowerCase().includes(query)))
      .sort((a, b) => b.mentions.length - a.mentions.length || a.name.localeCompare(b.name, 'zh-CN'))
      .slice(0, limit);
    return { entities };
  }
  const entityMatch = route.match(/^entities\/([a-z]+)\/(.+)$/);
  if (entityMatch && method === 'GET') {
    const type = entityMatch[1] as EntityType;
    const name = decodeURIComponent(entityMatch[2]);
    const record = entityIndex(await allDocs()).find(item => item.key === entityKey(type, name));
    if (!record) throw notFound('未找到该实体');
    return record;
  }
  if (route === 'tags' && method === 'GET') {
    const docs = await allDocs();
    const tags = await tagStore(docs);
    return { tags, sharedTags: await store.getSetting<string[]>('shared-tags', []) };
  }
  if (route === 'tags' && method === 'POST') {
    const input = body as unknown as { type: EntityType; name: string };
    const saved = await store.getSetting<Partial<TagStore>>('tags', {});
    const list = new Set(saved[input.type] || []);
    list.add(input.name.trim());
    await store.setSetting('tags', { ...saved, [input.type]: [...list] });
    return { tags: await tagStore(await allDocs()) };
  }
  if (route === 'tag-library' && method === 'GET') return { tags: await tagLibrary(await allDocs()) };
  if (route === 'tag-library' && method === 'POST') {
    const tag = String((body as unknown as { tag: string }).tag || '').trim();
    const shared = new Set(await store.getSetting<string[]>('shared-tags', []));
    if (tag) shared.add(tag);
    await store.setSetting('shared-tags', [...shared]);
    return { tags: await tagLibrary(await allDocs()) };
  }
  if (route === 'place-parent' && method === 'PUT') {
    const input = body as unknown as { key: string; parentKey: string | null };
    const parents = await store.getSetting<Record<string, string | null>>('place-parents', {});
    parents[input.key] = input.parentKey;
    await store.setSetting('place-parents', parents);
    return { entities: entityIndex(await allDocs()) };
  }

  // 计划类别 / 视图 / 顺序
  if (route === 'plan-categories' && method === 'GET') return { categories: await planCategories() };
  if (route === 'plan-categories' && method === 'POST') {
    const input = body as unknown as { name: string; color: string };
    const categories = await planCategories();
    const name = input.name.trim();
    if (categories.some(item => normalizeName(item.name) === normalizeName(name))) throw conflict('已有同名类别，请使用其他名称');
    if (categories.length >= 30) throw badRequest('最多可设置 30 个计划类别');
    const category = { id: `cat-${crypto.randomUUID()}`, name, color: input.color, order: Math.max(...categories.map(item => item.order ?? 0)) + 1 };
    const saved = (await store.getSetting<typeof categories>('plan-categories', [])).filter(item => !DEFAULT_CATEGORIES.some(entry => entry.id === item.id));
    await store.setSetting('plan-categories', [...saved, category]);
    return { category, categories: await planCategories() };
  }
  if (route === 'plan-categories/order' && method === 'PUT') {
    const ids = (body as unknown as { ids: string[] }).ids || [];
    const saved = (await store.getSetting<Array<{ id: string; name: string; color: string; order: number }>>('plan-categories', [])).filter(item => !DEFAULT_CATEGORIES.some(entry => entry.id === item.id));
    const ordered = [...saved].sort((a, b) => {
      const left = ids.indexOf(a.id), right = ids.indexOf(b.id);
      return (left < 0 ? ids.length : left) - (right < 0 ? ids.length : right);
    }).map((item, index) => ({ ...item, order: DEFAULT_CATEGORIES.length + index }));
    await store.setSetting('plan-categories', ordered);
    return { categories: await planCategories() };
  }
  if (route === 'plan-window-order') {
    if (method === 'GET') return { ids: await store.getSetting<string[]>('plan-window-order', []) };
    return store.setSetting('plan-window-order', (body as unknown as { ids: string[] }).ids || []).then(ids => ({ ids }));
  }
  if (route === 'plan-views') {
    if (method === 'GET') return { views: await store.getSetting('plan-views', []) };
    const views = (body as unknown as { views: unknown[] }).views || [];
    await store.setSetting('plan-views', views);
    return { views };
  }

  // 快捷事实：离线只保留钉选项，自动发现留空
  if (route === 'quick-facts' && method === 'GET') {
    const pinned = await store.getSetting<QuickFact[]>('quick-facts', []);
    const today = todayLocal();
    const alive = pinned.filter(fact => !fact.lastUsedAt || (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${fact.lastUsedAt}T00:00:00Z`)) / 86400000 <= 14);
    return { facts: alive.sort((a, b) => (b.lastUsedAt || '').localeCompare(a.lastUsedAt || '')).slice(0, 15) };
  }
  if (route === 'quick-facts/pin' && method === 'POST') {
    const input = body as unknown as Omit<QuickFact, 'id' | 'source' | 'count' | 'lastUsedAt'>;
    const pinned = await store.getSetting<QuickFact[]>('quick-facts', []);
    const signature = input.activities.map(item => item.name).sort().join('、');
    const existing = pinned.find(fact => fact.activities.map(item => item.name).sort().join('、') === signature);
    if (existing) {
      existing.lastUsedAt = todayLocal();
      existing.count += 1;
      await store.setSetting('quick-facts', pinned);
      return existing;
    }
    const fact: QuickFact = { id: crypto.randomUUID(), source: 'pinned', label: input.label, shortLabel: input.activities[0]?.name.slice(0, 6) || input.label.slice(0, 6), count: 1, note: input.note || '', time: input.time || '', activities: input.activities, places: input.places || [], people: input.people || [], foods: input.foods || [], lastUsedAt: todayLocal() };
    await store.setSetting('quick-facts', [...pinned, fact]);
    return fact;
  }
  const quickUseMatch = route.match(/^quick-facts\/(.+)\/use$/);
  if (quickUseMatch && method === 'POST') {
    const pinned = await store.getSetting<QuickFact[]>('quick-facts', []);
    const fact = pinned.find(item => item.id === quickUseMatch[1]);
    if (!fact) throw notFound('未找到该快捷事实');
    fact.lastUsedAt = todayLocal();
    fact.count += 1;
    await store.setSetting('quick-facts', pinned);
    return fact;
  }
  const quickDeleteMatch = route.match(/^quick-facts\/(.+)$/);
  if (quickDeleteMatch && method === 'DELETE') {
    const pinned = await store.getSetting<QuickFact[]>('quick-facts', []);
    if (!pinned.some(item => item.id === quickDeleteMatch[1])) throw notFound('未找到该快捷事实');
    await store.setSetting('quick-facts', pinned.filter(item => item.id !== quickDeleteMatch[1]));
    return { ok: true };
  }

  // 社交：单人本地，全部返回空快照 / 空列表
  if (route === 'social' && method === 'GET') {
    return { profile: { code: 'LOCAL', name: '本地' }, unreadNoticeCount: 0, friends: [], requests: [], windows: [], invitations: [], notices: [], cursor: 0, groups: [], organizations: [], organizationInvitations: [] };
  }
  if (route === 'shared-tasks' && method === 'GET') return { tasks: [] };
  if (route === 'social/read' && method === 'POST') return { ok: true };
  if (route.startsWith('friends') || route.startsWith('shared-windows') || route.startsWith('organizations') || route.startsWith('organization-invitations') || route.startsWith('friend-groups')) {
    throw new LocalHttpError(503, '本地模式暂不支持共享与好友功能', { error: '本地模式暂不支持共享与好友功能' });
  }
  if (route === 'personal-memory') {
    if (method === 'GET') return { version: '0', records: [], candidates: [], pending: 0, failed: 0 };
    return { version: '0', records: [], candidates: [], pending: 0, failed: 0 };
  }
  if (route === 'demo/accounts') return { accounts: [{ code: 'LOCAL', name: '本地' }] };
  if (route === 'demo/account') return { ok: true };

  // AI 兜底：手动草稿 / 规则解析
  if (route === 'capture/parse' && method === 'POST') {
    const input = body as unknown as { text: string; completion?: { date?: string; time?: string } };
    const anchor = /下班后|上班后|起床后|午休后/.test(input.text) && !input.completion;
    // 离线时用规则识别相对日期与中文时段，不再把「当前时间」误填成截止时间
    const local = input.completion ? null : localCaptureTime(input.text, todayLocal());
    const draft = captureDraftSchema.parse({
      id: crypto.randomUUID(),
      kind: local || anchor ? 'plan' : 'facts',
      date: local ? local.date : (anchor ? '' : (input.completion?.date || todayLocal())),
      time: local ? local.time : (anchor ? '' : (input.completion?.time || nowClock())),
      content: input.text,
      needsReview: true,
      reviewReason: local ? '离线规则识别，请核对用途和日期。' : '当前为手动草稿，请选择用途并核对日期和内容。',
    });
    return { today: todayLocal(), timezone: 'Asia/Shanghai', mode: 'manual', drafts: [draft], memoryCandidates: [], memoryMatches: {} };
  }
  if (route === 'parse-todo' && method === 'POST') {
    const text = String((body as unknown as { text: string }).text || '').trim();
    if (!text) return { title: '', dueDate: '', dueTime: '', priority: 'medium', list: '', tags: [] };
    const timeMatch = text.match(/([01]?\d|2[0-3])[:：]([0-5]\d)/);
    const dates: { date: string; rest: string } = { date: '', rest: text };
    const today = todayLocal();
    if (/今天/.test(text)) dates.date = today;
    else if (/明天/.test(text)) dates.date = addDays(today, 1);
    else if (/后天/.test(text)) dates.date = addDays(today, 2);
    return {
      title: text.replace(/今天|明天|后天/g, '').replace(/([01]?\d|2[0-3])[:：]([0-5]\d)/g, '').trim() || text,
      dueDate: dates.date,
      dueTime: timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}` : '',
      priority: /重要|优先/.test(text) ? 'high' : 'medium',
      list: '',
      tags: [],
    };
  }
  if (route === 'split-sentence' && method === 'POST') {
    return { result: { people: [], places: [], activities: [], foods: [], category: 'facts', time: '', tags: [] }, mode: 'ai' };
  }
  if (route === 'suggest-tags' && method === 'POST') return [];
  if (route === 'reverse-geocode') throw new LocalHttpError(503, '本地模式暂不支持位置解析', { error: '本地模式暂不支持位置解析' });
  if (route === 'weekly-summaries' && method === 'POST') return { ok: true, skipped: true, reason: '本地模式暂不生成周报', mode: 'manual' };

  // 数据导入导出（单机备份）
  if (route === 'export' && method === 'GET') {
    const docs = await allDocs();
    const keys = ['tags', 'shared-tags', 'plan-categories', 'plan-views', 'plan-window-order', 'quick-facts', 'place-parents'];
    const settings: Record<string, unknown> = {};
    for (const key of keys) settings[key] = await store.getSetting(key, null);
    return { format: 'diary-local-backup', version: 1, exportedAt: new Date().toISOString(), diaries: docs, settings };
  }
  if (route === 'import' && method === 'POST') {
    const payload = body as unknown as { diaries?: Doc[]; settings?: Record<string, unknown> };
    if (!Array.isArray(payload.diaries)) throw badRequest('备份文件格式不正确');
    let imported = 0;
    for (const entry of payload.diaries) {
      if (!entry?.date || !entry.document) continue;
      await store.writeDocument(entry.date, projectEntries(entry.document));
      imported++;
    }
    for (const [key, value] of Object.entries(payload.settings || {})) {
      if (value != null) await store.setSetting(key, value);
    }
    return { ok: true, imported };
  }

  throw notFound(`本地模式未实现的接口：${method} /api/${route}`);
}

export async function handleLocalUpload(file: File, date: string | undefined): Promise<{ path: string; name: string; size: number }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
  return { path: dataUrl, name: file.name, size: file.size, ...(date ? { date } : {}) } as { path: string; name: string; size: number };
}
