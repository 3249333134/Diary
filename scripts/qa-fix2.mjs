// 周条+时间轴、月视图宽度稳定、小票夹翻月的验证
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';
mkdirSync('qa/fix2', { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const date = '2026-11-04';
const shift = n => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = (id, title, due, time, important, urgent, extra = {}) => ({ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id, title, dueDate: due, dueTime: time, category: 'work', important, urgent, ...extra }) });
const rows = [
  T('t1', '重要且紧急的发布', shift(-1), '09:00', true, true),
  T('t2', '重要不紧急的季度规划', shift(1), '14:00', true, false),
  T('t3', '不重要但紧急的临时会议', date, '18:00', false, true),
  T('t4', '都不急的杂事', shift(2), '', false, false),
  T('t5', '已完成的评审', shift(-2), '11:00', true, true, { done: true, status: 'done' }),
];
const doc = (d = date) => emptyDiary(d);
async function openTab(p, name) { for (let i = 0; i < 6; i++) { try { await p.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true }).click({ timeout: 3000 }); return; } catch { await p.waitForTimeout(500); } } throw new Error('tab failed: ' + name); }
async function page(width, height) {
  const p = await browser.newPage({ viewport: { width, height }, hasTouch: width < 900 });
  p.setDefaultTimeout(12000);
  await p.clock.install({ time: new Date(date + 'T04:00:00Z') });
  await p.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = {};
    if (path === '/api/social') json = { profile: { code: 'ABCDEF123456', name: 'hongcheng' }, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0 };
    else if (path === '/api/social/events') return route.fulfill({ status: 204, body: '' });
    else if (path === '/api/auth/me') json = { id: 1, username: 'hongcheng' };
    else if (path.startsWith('/api/diaries/')) json = { document: doc(path.split('/').pop()), version: 'v0', exists: true };
    else if (path === '/api/actions') json = { tasks: rows, records: [] };
    else if (path === '/api/schedule') json = { tasks: rows };
    else if (path === '/api/plan-categories') json = { categories: [{ id: 'work', name: '工作', color: '#7bb4de', order: 0 }] };
    else if (path === '/api/entities') json = { entities: [] };
    else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
    else if (path === '/api/weeks') json = { start: date, end: date, entries: [{ date, document: doc(date) }] };
    else if (path === '/api/plan-views') json = { views: [] };
    else if (path === '/api/quick-facts') json = { facts: [] };
    else if (path === '/api/tag-library') json = { tags: [] };
    else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
    else if (path === '/api/obsidian-devices') json = { devices: [] };
    await route.fulfill({ json });
  });
  await p.goto('http://127.0.0.1:4320');
  return p;
}
const out = {};
// ① 周视图：周条 + 时间轴
let p = await page(390, 844);
await openTab(p, '日程');
await p.waitForTimeout(700);
await p.getByRole('navigation', { name: '计划视图' }).getByRole('button', { name: '周', exact: true }).click();
await p.waitForTimeout(600);
out.stripVisible = await p.locator('.calendar-week-strip').isVisible();
out.stripDays = await p.locator('.week-strip-day').count();
await p.screenshot({ path: 'qa/fix2/week-strip.png' });
// 点周条第 4 天 → 展开当天详情
await p.locator('.week-strip-day').nth(3).click();
await p.waitForTimeout(600);
out.dayAgendaOpen = await p.locator('.calendar-focused-day').isVisible();
out.backButton = await p.getByRole('button', { name: '返回周视图' }).isVisible().catch(() => false);
await p.screenshot({ path: 'qa/fix2/week-day-detail.png' });
await p.getByRole('button', { name: '返回周视图' }).click();
await p.waitForTimeout(500);
out.backToStrip = await p.locator('.calendar-week-strip').isVisible();
// ② 月视图宽度稳定：先选 11-01（1 项），再选 11-04（多项），比较月历网格宽度
await p.getByRole('navigation', { name: '计划视图' }).getByRole('button', { name: '月', exact: true }).click();
await p.waitForTimeout(600);
const gridWidth = async () => p.evaluate(() => document.querySelector('.calendar-month')?.getBoundingClientRect().width || 0);
await p.locator('.calendar-date').nth(0).click();
await p.waitForTimeout(600);
const w1 = await gridWidth();
await p.locator('.calendar-date[data-aria-label*="11-04"], .calendar-day[data-calendar-date="2026-11-04"] .calendar-date').first().click().catch(async () => { await p.locator('.calendar-day[data-calendar-date="2026-11-04"] .calendar-date').click(); });
await p.waitForTimeout(600);
const w2 = await gridWidth();
out.monthWidthBefore = w1; out.monthWidthAfter = w2; out.monthWidthStable = Math.abs(w1 - w2) < 0.5;
await p.screenshot({ path: 'qa/fix2/month-selected.png' });
await p.close();
// ③ 小票夹翻月（我的 → 小票夹总览）
p = await page(390, 844);
await openTab(p, '我的');
await p.waitForTimeout(900);
const nav = p.locator('.receipt-month-nav');
out.receiptNavVisible = await nav.isVisible().catch(() => false);
if (out.receiptNavVisible) {
  out.receiptLabel1 = (await nav.locator('strong').innerText()).trim();
  await nav.getByRole('button', { name: '下个月' }).click();
  await p.waitForTimeout(700);
  out.receiptLabel2 = (await nav.locator('strong').innerText()).trim();
  await p.screenshot({ path: 'qa/fix2/receipt-next-month.png' });
}
await p.close();
await browser.close();
console.log(JSON.stringify(out, null, 1));
