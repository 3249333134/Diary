// 日记页当月总览：小月历显示哪些天写过日记，点日期直接跳到那天。
// 数据来自 listDiaries（本地模式与云端模式都实现），当月范围内返回已有记录的日期。
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from './api';
import { planClock } from './planFilters';
import './diary-month.css';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};

const shiftMonth = (month: string, delta: number) => {
  const [y, m] = month.split('-').map(Number);
  const next = new Date(y, m - 1 + delta, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
};

export function DiaryMonthOverview({ date, onDate }: { date: string; onDate: (date: string) => void }) {
  const [month, setMonth] = useState(() => date.slice(0, 7));
  const [dates, setDates] = useState<Set<string> | null>(null);

  // 外部跳转日期时，月历跟随到对应月份
  useEffect(() => { setMonth(date.slice(0, 7)); }, [date]);

  useEffect(() => {
    let active = true;
    setDates(null);
    (async () => {
      try {
        const result = await api.listDiaries(`${month}-01`, monthEnd(month));
        if (active) setDates(new Set(result.dates || []));
      } catch {
        if (active) setDates(new Set());
      }
    })();
    return () => { active = false; };
  }, [month]);

  const today = planClock().date;
  const touchStart = useRef<number | null>(null);
  const cells = useMemo(() => {
    const days = Number(monthEnd(month).slice(8));
    const list = Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
    const offset = (new Date(`${month}-01T00:00:00`).getDay() + 6) % 7; // 周一开头
    return [...Array<null>(offset).fill(null), ...list];
  }, [month]);

  const recorded = dates ? [...dates].filter(d => d.startsWith(month)).length : 0;

  return <section className="diary-month" aria-label="当月日记日历"
    onTouchStart={e => { touchStart.current = e.touches[0]?.clientX ?? null; }}
    onTouchEnd={e => {
      const start = touchStart.current;
      touchStart.current = null;
      if (start == null) return;
      const dx = (e.changedTouches[0]?.clientX ?? start) - start;
      if (Math.abs(dx) > 48) setMonth(shiftMonth(month, dx < 0 ? 1 : -1));
    }}>
    <header className="diary-month-head">
      <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="上一个月"><ChevronLeft size={16} /></button>
      <strong>{month.replace('-', '年')}月</strong>
      <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="下一个月"><ChevronRight size={16} /></button>
      <span className="diary-month-count" role="status">{dates ? `${recorded} 天有记录` : '正在读取…'}</span>
    </header>
    <div className="diary-month-week" aria-hidden="true">{WEEKDAYS.map(w => <i key={w}>{w}</i>)}</div>
    <div className="diary-month-grid">
      {cells.map((day, i) => day
        ? <button type="button" key={day} className="diary-month-day"
            data-recorded={dates?.has(day) || undefined}
            data-today={day === today || undefined}
            data-selected={day === date || undefined}
            title={dates?.has(day) ? `${day} · 已有记录` : day}
            onClick={() => onDate(day)}>
          <span>{Number(day.slice(8))}</span>
          {dates?.has(day) && <i aria-label="有记录" />}
        </button>
        : <i key={`blank-${i}`} className="diary-month-blank" />)}
    </div>
  </section>;
}
