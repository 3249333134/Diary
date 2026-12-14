// 勾选日程 checkbox 实测：触屏点按 .calendar-chip-check input，验证完成动作触发且不误开编辑弹窗
import { chromium } from 'playwright-core';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';

const date = '2026-11-26';
const shift = n => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = (id, title, due, time, extra = {}) => ({ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id, title, dueDate: due, dueTime: time, category: 'work', important: true, urgent: true, ...extra }) });
const rows = [T('t1', '需求评审会', date, '10:30'), T('t2', '02icd脱密', date, '11:00'), T('t3', '周报整理', shift(1), '14:00')];
const doc = d => emptyDiary(d);
const actions = [];
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
page.setDefaultTimeout(15000);
await page.clock.install({ time: new Date(`${date}T02:00:00Z`) });
await page.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/api/actions' && route.request().method() === 'POST') {
    actions.push(route.request().postDataJSON());
    return route.fulfill({ json: { diary: { document: doc(date), version: 'v1', exists: true } } });
  }
  let json = {};
  if (path === '/api/social') json = { profile: { code: 'QA', name: 'h' }, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0 };
  else if (path === '/api/social/events') return route.fulfill({ status: 204, body: '' });
  else if (path === '/api/auth/me') json = { id: 1, username: 'h' };
  else if (path.startsWith('/api/diaries/')) json = { document: doc(path.split('/').pop()), version: 'v0', exists: true };
  else if (path === '/api/actions') json = { tasks: rows, records: [] };
  else if (path === '/api/schedule') json = { tasks: rows };
  else if (path === '/api/plan-categories') json = { categories: [{ id: 'work', name: '工作', color: '#7bb4de', order: 0 }] };
  else if (path === '/api/weeks') json = { start: date, end: date, entries: [] };
  else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
  else if (path === '/api/obsidian-devices') json = { devices: [] };
  else if (path === '/api/entities') json = { entities: [] };
  else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
  else if (path === '/api/quick-facts') json = { facts: [] };
  else json = {};
  await route.fulfill({ json });
});
await page.goto('http://127.0.0.1:4320');
await page.waitForTimeout(1500);

// 进入日程页
const navPlan = page.getByRole('button', { name: '日程', exact: true }).first();
await navPlan.click();
await page.waitForTimeout(1200);
const layout = await page.locator('.plan-toolbar').textContent().catch(() => '');
console.log('toolbar:', (layout || '').slice(0, 60));
const chips = await page.locator('.calendar-chip').count();
console.log('chips visible:', chips);
await page.screenshot({ path: 'qa/check/before.png' });

// 点第一个 chip 的勾选框（触屏 tap）
const check = page.locator('.calendar-chip-check input').first();
console.log('check count:', await page.locator('.calendar-chip-check').count());
await check.tap();
await page.waitForTimeout(1200);
console.log('actions POST:', JSON.stringify(actions));
// 勾选不应打开编辑弹窗
const dialogVisible = await page.locator('.compact-sheet, .todo-modal, [role=dialog]:visible').count();
console.log('dialogs open after tap:', dialogVisible);
await page.screenshot({ path: 'qa/check/after.png' });
// 再试第二个 chip 的勾选框
if (await page.locator('.calendar-chip-check input').count() > 1) {
  await page.locator('.calendar-chip-check input').nth(1).tap();
  await page.waitForTimeout(800);
  console.log('actions POST (2nd):', actions.length);
}
await browser.close();
