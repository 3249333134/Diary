// 折叠屏适配验证：双折叠展开（近方形）、三折叠（半展/全展）
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';
mkdirSync('qa/fold', { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const date = '2026-11-05';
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
async function page(width, height, name) {
  const p = await browser.newPage({ viewport: { width, height }, hasTouch: true, deviceScaleFactor: 1 });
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
  await p.waitForTimeout(800);
  return p;
}
const out = {};
const VIEWPORTS = [
  ['fold-inner', 676, 841],
  ['fold-inner-land', 841, 674],
  ['tri-half', 865, 1234],
  ['tri-full', 1234, 865],
];
for (const [name, width, height] of VIEWPORTS) {
  // ① 日记页（先切换到日记工作区）
  let p = await page(width, height, name);
  await openTab(p, '日记');
  await p.waitForTimeout(800);
  out[`${name}.dateRailVisible`] = await p.locator('.date-rail').isVisible();
  out[`${name}.railNavVisible`] = await p.locator('.date-rail .section-nav').isVisible().catch(() => false);
  const navPos = await p.evaluate(() => { const el = document.querySelector('.date-rail .section-nav') || document.querySelector('.section-nav'); return el ? getComputedStyle(el).position : 'missing'; });
  out[`${name}.navPosition`] = navPos;
  out[`${name}.noBottomBar`] = !(await p.evaluate(() => { const el = [...document.querySelectorAll('.section-nav')].find(x => getComputedStyle(x).position === 'fixed'); return !!el; }));
  out[`${name}.foldAttr`] = await p.evaluate(() => document.documentElement.dataset.fold || '');
  await p.screenshot({ path: `qa/fold/${name}-diary.png`, fullPage: false });
  // ② 日程页（月视图）
  await openTab(p, '日程');
  await p.waitForTimeout(800);
  await p.getByRole('navigation', { name: '计划视图' }).getByRole('button', { name: '月', exact: true }).click().catch(() => {});
  await p.waitForTimeout(600);
  out[`${name}.planCalendarVisible`] = await p.locator('.plan-calendar').isVisible().catch(() => false);
  await p.screenshot({ path: `qa/fold/${name}-plan.png`, fullPage: false });
  // ③ 我的页
  await openTab(p, '我的');
  await p.waitForTimeout(800);
  await p.screenshot({ path: `qa/fold/${name}-mine.png`, fullPage: false });
  await p.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
