// 重复系列展开：与服务端 apps/api/src/recurrence.ts 逻辑一致，
// 仅把 node:crypto 的 sha256 换成同一输入的稳定哈希，保证本地期次 id 稳定。
import { localMinute, todoSchema, type DiaryDocument, type Todo, type TodoRepeat } from '@diary/contracts';
import { addDays, weekStart } from './date';
import { stableHash } from './hash';

export function syncSeriesCheckins(document: DiaryDocument) {
  const todos = document.todos;
  for (const root of todos) {
    if (!root.recurrenceAnchor || root.deletedAt) continue;
    const count = todos.filter(t => t.seriesId === root.id && t.done && !t.deletedAt && t.checkinEnabled !== false).length + (root.done && root.checkinEnabled !== false ? 1 : 0);
    if (count > 0 || root.checkins || root.checkinEnabled === true) root.checkins = count;
  }
}

export const isSeries = (task: Todo) => !!task.recurrenceAnchor && ['daily', 'weekly', 'monthly'].includes(task.seriesTemplate?.repeat?.type || task.repeat?.type || '');

export function firstOccurrence(date: string, repeat: TodoRepeat): string {
  if (!repeat || !['daily', 'weekly', 'monthly'].includes(repeat.type)) return date;
  const probe = todoSchema.parse({ id: 'repeat-probe', title: '重复日程', dueDate: date, recurrenceAnchor: date, repeat: { ...repeat, interval: 1 } });
  let first = date;
  for (let i = 0; i < 366 && !occursOn(probe, first); i++) first = addDays(first, 1);
  if (!occursOn(probe, first)) throw new Error('重复规则没有有效的首次日期，请检查结束日期');
  return first;
}

export const occurrenceId = (series: string, date: string) => `occ-${stableHash(`${series}:${date}`).slice(0, 32)}`;

export function templateAt(root: Todo, date: string) {
  let template: Todo = todoSchema.parse(root.seriesTemplate || root);
  let anchor = root.recurrenceAnchor!;
  let stopped = false;
  for (const change of [...(root.seriesChanges || [])].sort((a, b) => a.from.localeCompare(b.from))) {
    if (change.from > date) break;
    stopped = change.stop;
    template = todoSchema.parse(change.template);
    anchor = template.dueDate || change.from;
  }
  return stopped ? null : { template, anchor };
}

export function occursOn(root: Todo, date: string) {
  if (!isSeries(root) || date < root.recurrenceAnchor! || root.deletedAt) return false;
  const current = templateAt(root, date);
  if (!current) return false;
  const { template, anchor } = current;
  const rule = template.repeat;
  if (!rule || rule.type === 'none' || (rule.until && date > rule.until)) return false;
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86400000;
  if (days < 0) return false;
  const interval = rule.interval || 1;
  if (rule.type === 'daily') return days % interval === 0;
  if (rule.type === 'weekly') {
    const weeks = (Date.parse(`${weekStart(date)}T00:00:00Z`) - Date.parse(`${weekStart(anchor)}T00:00:00Z`)) / 604800000;
    return weeks % interval === 0 && (rule.weekdays?.length ? rule.weekdays : [new Date(`${anchor}T00:00:00Z`).getUTCDay()]).includes(new Date(`${date}T00:00:00Z`).getUTCDay());
  }
  if (rule.type === 'monthly') {
    const [y, m, d] = date.split('-').map(Number);
    const [ay, am, ad] = anchor.split('-').map(Number);
    return ((y - ay) * 12 + m - am) % interval === 0 && d === Math.min(rule.monthDay || ad, new Date(Date.UTC(y, m, 0)).getUTCDate());
  }
  return false;
}

export function deriveOccurrence(root: Todo, date: string): Todo | null {
  if (!occursOn(root, date)) return null;
  const { template, anchor } = templateAt(root, date)!;
  const offset = template.startDate ? (Date.parse(`${template.startDate}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86400000 : null;
  return todoSchema.parse({
    ...template,
    id: occurrenceId(root.id, date),
    seriesId: root.id,
    occurrenceDate: date,
    recurrenceAnchor: undefined,
    seriesTemplate: undefined,
    seriesChanges: undefined,
    repeat: template.repeat,
    dueDate: date,
    plannedDate: '',
    time: '',
    startDate: offset === null ? '' : addDays(date, offset),
    checkins: root.checkins,
    done: false,
    status: 'todo',
    completion: undefined,
    completedAt: undefined,
    operationId: undefined,
    deletedAt: undefined,
  });
}

/** 与服务端 taskSpan 一致：普通任务「创建→截止」，系列期次「上一期截止→本期截止」。 */
export function taskSpan(task: Todo, root?: Todo) {
  const resolve = (target: Todo, periodStart?: string) => {
    const start = periodStart ?? (target.seriesId ? '' : localMinute(target.createdAt || ''));
    const end = target.dueDate || target.plannedDate ? `${target.dueDate || target.plannedDate}T${(target.dueDate ? target.dueTime : target.time) || '23:59'}` : '';
    return start && end && start < end ? { start, end, startKind: periodStart ? 'period' as const : 'created' as const } : undefined;
  };
  if (task.seriesId && (!root || !isSeries(root))) return undefined;
  if (root && task.occurrenceDate && task.occurrenceDate > root.recurrenceAnchor!) {
    for (let date = addDays(task.occurrenceDate, -1); date >= root.recurrenceAnchor!; date = addDays(date, -1)) {
      const previous = deriveOccurrence(root, date);
      if (previous) return resolve(task, `${date}T${previous.dueTime || previous.time || '23:59'}`);
    }
    return undefined;
  }
  return resolve({ ...task, seriesId: undefined });
}
