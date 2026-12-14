import { chromium } from 'playwright-core';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';
const date = '2026-11-25';
const shift = n => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = (id, title, due, time, important, urgent, extra = {}) => ({ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id, title, dueDate: due, dueTime: time, category: 'work', important, urgent, ...extra }) });
const rows = [T('t1', '需求评审会', date, '21:58', true, true), T('t2', '周报整理', date, '23:00', true, false), T('t3', '体检预约', shift(1), '14:00', false, true)];
const doc = d => emptyDiary(d);
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T05:00:00Z`) });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = {};
    if (path === '/api/social') json = { profile: { code: 'QA', name: 'h' }, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0 };
    else if (path === '/api/social/events') return route.fulfill({ status: 204, body: '' });
    else if (path === '/api/auth/me') json = { id: 1, username: 'h' };
    else if (path.startsWith('/api/diaries/')) json = { document: doc(path.split('/').pop()), version: 'v0', exists: true };
    else if (path === '/api/actions') json = { tasks: rows, records: [] };
    else if (path === '/api/schedule') json = { tasks: rows };
    else if (path === '/api/plan-categories') json = { categories: [{ id: 'work', name: '工作', color: '#7bb4de', order: 0 }] };
    else if (path === '/api/weeks') json = { start: date, end: date, entries: [{ date, document: doc(date) }] };
    else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
    else if (path === '/api/obsidian-devices') json = { devices: [] };
    else if (path === '/api/entities') json = { entities: [] };
    else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
    else if (path === '/api/quick-facts') json = { facts: [] };
    else json = {};
    await route.fulfill({ json });
  });
  await page.goto('http://127.0.0.1:4320');
  await page.waitForTimeout(1200);
  return page;
}
// ① 手机端：打开新建 → 日程 → 截止时间滚轮（验证单行五列）
{
  const page = await setup(390, 844);
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '新建日程或日记' }).click().catch(async () => { await page.getByRole('button', { name: '日程', exact: true }).first().click().catch(() => {}); });
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'qa/r5/create-plan.png' });
  const trigger = page.locator('[aria-label="截止时间"]').first();
  await trigger.click(); await page.waitForTimeout(700);
  const wheels = await page.locator('.ios-wheel-group .ios-wheel').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return Math.round(r.top); }));
  console.log('wheelsTop:', JSON.stringify(wheels));
  await page.screenshot({ path: 'qa/r5/picker-390.png' });
  await page.close();
}
// ② 桌面端：编辑日程 → 截止时间 + 提醒提示
{
  const page = await setup(1280, 900);
  const chip = page.locator('.calendar-chip').first();
  await chip.click(); await page.waitForTimeout(900);
  const hint = await page.locator('.plan-reminder-hint').first().textContent().catch(() => null);
  console.log('editHint:', hint);
  const trigger = page.locator('[aria-label="截止时间"]').first();
  await trigger.click(); await page.waitForTimeout(700);
  await page.screenshot({ path: 'qa/r5/picker-desktop.png' });
  await page.close();
}
await browser.close();
