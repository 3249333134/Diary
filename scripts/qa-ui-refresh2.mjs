// QA：周视图周板 / 列表四象限徽标 / 小票夹月历点击进当天小票
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';
mkdirSync('qa/ui-refresh2', { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const date = '2026-11-04';
const shift = (n) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const T = (id, title, due, time, important, urgent) => ({ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id, title, dueDate: due, dueTime: time, category: 'work', important, urgent }) });
const rows = [
  T('t1', '重要且紧急的发布', shift(-1), '09:00', true, true),
  T('t2', '重要不紧急的规划', shift(1), '14:00', true, false),
  T('t3', '不重要但紧急', date, '18:00', false, true),
  T('t4', '都不急的杂事', shift(2), '', false, false),
];
async function page(width, height) {
  const p = await browser.newPage({ viewport: { width, height } });
  p.setDefaultTimeout(12000);
  await p.clock.install({ time: new Date(date + 'T04:00:00Z') });
  p.on('pageerror', e => console.log('PAGEERROR:', e.message.slice(0, 200)));
  await p.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = {};
    if (path === '/api/auth/me') json = { id: 1, username: '本地演示' };
    else if (path.startsWith('/api/diaries/')) json = { document: emptyDiary(path.split('/').pop() || date), version: 'v0', exists: true };
    else if (path === '/api/actions') json = { tasks: rows, records: [] };
    else if (path === '/api/schedule') json = { tasks: rows };
    else if (path === '/api/plan-categories') json = { categories: [{ id: 'work', name: '工作', color: '#7bb4de', order: 0 }] };
    else if (path === '/api/entities') json = { entities: [] };
    else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
    else if (path === '/api/weeks') json = { start: date, end: date, entries: [] };
    else if (path === '/api/plan-views') json = { views: [] };
    else if (path === '/api/quick-facts') json = { facts: [] };
    else if (path === '/api/tag-library') json = { tags: [] };
    else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
    else if (path === '/api/obsidian-devices') json = { devices: [] };
    await route.fulfill({ json });
  });
  await p.goto('http://127.0.0.1:4320');
  await p.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日程', exact: true }).click();
  return p;
}

// 1) 周视图周板
let p = await page(1280, 900);
await p.getByRole('navigation', { name: '计划视图' }).getByRole('button', { name: '周', exact: true }).click();
await p.waitForTimeout(600);
console.log('week board visible:', await p.locator('.calendar-week-board').isVisible().catch(() => false));
console.log('week columns:', await p.locator('.week-board-column').count());
console.log('board chips:', await p.locator('.calendar-week-board .calendar-chip').count());
await p.screenshot({ path: 'qa/ui-refresh2/week-desktop.png' });
await p.getByRole('button', { name: '下一期', exact: true }).click();
await p.waitForTimeout(400);
console.log('after next, label:', await p.locator('.plan-date-range').innerText());
await p.getByRole('button', { name: '上一期', exact: true }).click();
await p.waitForTimeout(400);
console.log('after prev, label:', await p.locator('.plan-date-range').innerText());
await p.setViewportSize({ width: 390, height: 844 });
await p.waitForTimeout(500);
await p.screenshot({ path: 'qa/ui-refresh2/week-mobile.png' });
await p.close();

// 2) 列表视图四象限徽标
p = await page(1280, 900);
await p.getByRole('navigation', { name: '计划视图' }).getByRole('button', { name: '列表', exact: true }).click();
await p.waitForTimeout(600);
const badges = await p.locator('.plan-list-view .plan-urgency-label').allInnerTexts();
console.log('list urgency badges:', JSON.stringify(badges));
await p.locator('.plan-list-view').screenshot({ path: 'qa/ui-refresh2/list-quadrant.png' });
await p.close();

// 3) 小票夹月历点击 → 当天小票
p = await page(1280, 900);
await p.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '我的', exact: true }).click();
await p.waitForTimeout(1200);
console.log('receipt clickable cells:', await p.locator('.receipt-day-cell[data-has-receipts]').count());
await p.locator('.receipt-day-cell[data-has-receipts]').first().click();
await p.waitForTimeout(1000);
console.log('vault open:', await p.locator('.receipt-vault').isVisible().catch(() => false));
await p.screenshot({ path: 'qa/ui-refresh2/vault-day.png' });
await p.close();
await browser.close();
console.log('done');
