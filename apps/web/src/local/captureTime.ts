/** 离线规则时间识别：云端 AI 不可用时的兜底，避免把「当前时间」误当截止时间。 */
import { addDays, weekStart } from './date';

const CN_DIGITS: Record<string, number> = { 零:0, 一:1, 二:2, 两:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9, 十:10 };

function cnNumber(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (Object.prototype.hasOwnProperty.call(CN_DIGITS, raw)) return CN_DIGITS[raw];
  if (/^[一二三四五六七八九]十[一二三四五六七八九]?$/.test(raw)) return CN_DIGITS[raw[0]] * 10 + (raw[2] ? CN_DIGITS[raw[2]] : 0);
  if (/^十[一二三四五六七八九]$/.test(raw)) return 10 + CN_DIGITS[raw[1]];
  return NaN;
}

/** 识别「明天下午五点半」「下周三 15:00」「12月20日晚上8点」等相对日期与时段；无时间词返回 null。 */
export function localCaptureTime(text: string, today: string): { date: string; time: string } | null {
  let date = today, matched = false;
  const monthDay = text.match(/(\d{1,2})月(\d{1,2})[日号]/);
  if (monthDay) {
    const year = new Date().getFullYear();
    const md = `${monthDay[1].padStart(2,'0')}-${monthDay[2].padStart(2,'0')}`;
    date = `${year}-${md}` < today ? `${year+1}-${md}` : `${year}-${md}`;
    matched = true;
  } else if (/大后天/.test(text)) { date = addDays(today, 3); matched = true; }
  else if (/后天/.test(text)) { date = addDays(today, 2); matched = true; }
  else if (/明天|明日|明晚/.test(text)) { date = addDays(today, 1); matched = true; }
  else if (/今天|今晚|今日|今早/.test(text)) matched = true;
  const week = text.match(/(下|本|这)?(?:周|星期|礼拜)([一二三四五六日天1-7])/);
  if (week) {
    const idx = /[1-7]/.test(week[2]) ? (Number(week[2]) + 6) % 7 : ['一','二','三','四','五','六','日','天'].indexOf(week[2]);
    if (idx >= 0) {
      let target = addDays(weekStart(today), idx + (week[1] === '下' ? 7 : 0));
      if (target < today && week[1] !== '下') target = addDays(target, 7);
      date = target; matched = true;
    }
  }
  let time = '';
  const colon = text.match(/([01]?\d|2[0-3])[:：]([0-5]\d)/);
  const cnTime = text.match(/(凌晨|早上|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[点时](半|一刻|三刻|[0-5]?\d分?|[一二三四五六七八九十]{1,3}分?)?/);
  if (colon || cnTime) {
    let hour = colon ? Number(colon[1]) : cnNumber(cnTime![2]);
    let minute = 0;
    if (colon) minute = Number(colon[2]);
    else {
      const tail = cnTime![3] || '';
      if (tail === '半') minute = 30;
      else if (tail === '一刻') minute = 15;
      else if (tail === '三刻') minute = 45;
      else if (/^\d/.test(tail)) minute = Number(tail.replace('分',''));
      else if (/^[一二三四五六七八九十]{1,3}分?$/.test(tail)) minute = cnNumber(tail.replace('分',''));
      const period = cnTime![1] || (/下午|傍晚|晚上|夜里/.test(text) ? '下午' : '');
      if (/下午|傍晚|晚上|夜里/.test(period) && hour < 12) hour += 12;
      if (period === '中午' && hour < 11) hour += 12;
      if (hour === 24) hour = 0;
    }
    if (Number.isFinite(hour) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      time = `${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`;
      matched = true;
    }
  }
  return matched ? { date, time } : null;
}
