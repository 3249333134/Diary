// 「我的 · 小票夹」当月总览：GitHub 式日历网格，每天一个小方块，
// 内部 2×2 四格分别对应四象限——那天出现过哪种象限的日程就点亮哪种颜色，
// 四种都有就四色齐亮。日期归属与日历一致：计划跨度按 spanOnDate 展开，
// 普通任务取 dueDate/plannedDate。数据来自 schedule 接口当月查询。
import { useEffect, useMemo, useRef, useState } from 'react';
import { spanOnDate } from '@diary/contracts';
import { api, type ActionRow } from './api';
import { QUADRANTS, urgency } from './planUrgency';
import { rowSpan } from './calendarIntervals';
import { planClock } from './planFilters';

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

export function ReceiptOverview({ onOpenDay }: { onOpenDay?: (date: string) => void }) {
  const today = planClock().date;
  const [monthOffset, setMonthOffset] = useState(0);
  const shiftMonth = (base: string, n: number) => {
    const [y, m] = base.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const month = shiftMonth(today.slice(0, 7), monthOffset);
  const first = `${month}-01`;
  const [rows, setRows] = useState<ActionRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const touchStart = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    setRows(null);
    setFailed(false);
    (async () => {
      try {
        const all: ActionRow[] = [];
        let cursor: string | undefined;
        do {
          const page = await api.schedule(first, monthEnd(month), cursor);
          all.push(...page.tasks);
          cursor = page.nextCursor;
        } while (cursor && active);
        if (active) setRows(all);
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => { active = false; };
  }, [first, month]);

  const overview = useMemo(() => {
    const daysInMonth = Number(monthEnd(month).slice(8));
    const monthDates = Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
    const counts: Record<string, number> = {};
    const byDay = new Map<string, { set: Set<string>; count: number }>();
    let done = 0, total = 0;
    const touch = (date: string, q: string) => {
      const entry = byDay.get(date) || { set: new Set<string>(), count: 0 };
      entry.set.add(q);
      entry.count++;
      byDay.set(date, entry);
    };
    for (const row of rows || []) {
      const task = row.task;
      if (task.deletedAt || task.status === 'cancelled') continue;
      const q = urgency(task)?.id || 'q4';
      const span = rowSpan(row);
      const dates = span
        ? monthDates.filter(date => spanOnDate(span, date))
        : [task.dueDate || task.plannedDate || ''].filter(date => date.startsWith(month));
      if (!dates.length) continue;
      if (task.status === 'done' || task.done) done += dates.length;
      total += dates.length;
      counts[q] = (counts[q] || 0) + dates.length;
      for (const date of dates) touch(date, q);
    }
    const offset = (new Date(`${first}T00:00:00`).getDay() + 6) % 7; // 周一开头
    const cells: (string | null)[] = [...Array<null>(offset).fill(null), ...monthDates];
    return { cells, byDay, counts, done, days: byDay.size, total };
  }, [rows, month, first]);

  if (failed) return <p className="receipt-overview-status" role="status">日程总览暂时读取不到</p>;

  return <div className="receipt-overview"
    onTouchStart={e => { touchStart.current = e.touches[0]?.clientX ?? null; }}
    onTouchEnd={e => {
      const start = touchStart.current;
      touchStart.current = null;
      if (start == null) return;
      const dx = (e.changedTouches[0]?.clientX ?? start) - start;
      if (Math.abs(dx) > 48) setMonthOffset(o => o + (dx < 0 ? 1 : -1));
    }}>
    <div className="receipt-month-nav">
      <button type="button" className="receipt-month-step" aria-label="上个月" onClick={() => setMonthOffset(o => o - 1)}>‹</button>
      <strong aria-live="polite">{month.replace('-', ' 年 ')} 月{monthOffset === 0 ? ' · 本月' : ''}</strong>
      <button type="button" className="receipt-month-step" aria-label="下个月" onClick={() => setMonthOffset(o => o + 1)}>›</button>
    </div>
    <div className="receipt-week-head" aria-hidden="true">{WEEKDAYS.map(w => <i key={w}>{w}</i>)}</div>
    <div className="receipt-month-grid" aria-label={`${month} 日程总览`}>
      {overview.cells.map((date, i) => date
        ? <button key={date} type="button" className="receipt-day-cell" data-today={date === today || undefined}
            data-has-receipts={!!overview.byDay.get(date)?.count || undefined}
            onClick={() => onOpenDay?.(date)}
            aria-label={`查看 ${date} 的小票，${overview.byDay.get(date)?.count || 0} 条日程`}
            title={`${date} · ${overview.byDay.get(date)?.count || 0} 条日程，点击查看当天小票`}>
          {QUADRANTS.map(q => {
            const on = overview.byDay.get(date)?.set.has(q.id);
            return <i key={q.id} className={on ? 'q-dot on' : 'q-dot'} style={on ? { background: q.color } : undefined}/>;
          })}
        </button>
        : <i key={`blank-${i}`} className="receipt-day-blank"/>)}
    </div>
    <div className="receipt-month-legend">
      <span className="legend-chip"><i className="legend-check"/>已完成 {overview.done}</span>
      {QUADRANTS.map(q => <span key={q.id} className="legend-chip"><i style={{ background: q.color }}/>{overview.counts[q.id] || 0}</span>)}
      <span className="legend-chip legend-total">{overview.days} 天 · {overview.total} 条</span>
    </div>
  </div>;
}
