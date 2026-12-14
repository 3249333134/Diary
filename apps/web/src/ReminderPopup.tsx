import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { GlassDialog } from './GlassUI';
import { dismissReminder, REMINDER_FIRED_EVENT, type ReminderFired } from './reminderCore';
import './plan-glass.css';

/** 到点提醒的应用内弹窗：系统通知在前台触发或浏览器轮询命中时排入队列，逐条展示。 */
export function ReminderPopup({ onOpen }: { onOpen?: (reminder: ReminderFired) => void }) {
  const [queue, setQueue] = useState<ReminderFired[]>([]);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const receive = (event: Event) => {
      const reminder = (event as CustomEvent<ReminderFired>).detail;
      if (!reminder?.key || seen.current.has(reminder.key)) return;
      seen.current.add(reminder.key);
      setQueue(old => [...old, reminder]);
    };
    window.addEventListener(REMINDER_FIRED_EVENT, receive);
    return () => window.removeEventListener(REMINDER_FIRED_EVENT, receive);
  }, []);
  const current = queue[0];
  if (!current) return null;
  const close = (open = false) => {
    dismissReminder(current.key, current.date);
    setQueue(old => old.slice(1));
    if (open) onOpen?.(current);
  };
  return <GlassDialog className="plan-edit-dialog glass-confirm reminder-dialog" label="日程提醒" onClose={() => close(false)}>
    <header><h2>日程提醒</h2><button type="button" className="square-button" aria-label="关闭提醒" onClick={() => close(false)}><X size={18}/></button></header>
    <p><strong>{current.title}</strong><br/>{current.date} {current.time || '全天'} 开始</p>
    <footer><button type="button" className="quiet-button" onClick={() => close(false)}>知道了</button><button type="button" className="save-button" onClick={() => close(true)}>查看</button></footer>
  </GlassDialog>;
}
