// UI 改版可视化检查：我的页 / 日记页(月历) / 日程两周视图
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';

const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const date = '2026-11-04';
const shift = (n) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const rows = Array.from({ length: 6 }, (_, i) => ({
  date, version: 'v0',
  task: todoSchema.parse({
    id: 'task-' + i,
    title: ['每周项目例会', '教王文强数学', '飞北海出差', '和小明小组讨论', '零二调试联调', '写周报'][i],
    dueDate: i % 2 ? shift(i - 2) : date,
    dueTime: i % 2 ? '' : ['10:00', '14:00', '16:30', '', '', ''][i],
    startDate: shift(-1), startTime: i === 0 ? '09:00' : '',
    category: i % 2 ? 'personal' : 'work', important: i % 3 !== 2, urgent: i % 2 === 0,
    ...(i < 2 ? { seriesId: 'series-' + i, occurrenceDate: date } : {}),
    ...(i === 4 ? { status: 'doing' } : {})
  }),
  sourceExists: false, completionExists: false
}));
const diaryDates = [shift(-4), shift(-3), shift(-1), date, shift(2)];

await mkdir('qa/ui-refresh', { recursive: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(10000);
page.on('pageerror', e => console.log('PAGEERROR:', e.message.slice(0, 200)));
await page.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname, method = req.method();
  let json = {};
  if (path === '/api/auth/me') json = { id: 1, username: 'hongcheng' };
  else if (path === '/api/social') json = { profile: { code: '88A8E7FDDA59', name: 'hongcheng' }, unreadNoticeCount: 0, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0, groups: [], organizations: [], organizationInvitations: [] };
  else if (path.startsWith('/api/diaries/') && method === 'GET') json = { document: emptyDiary(path.split('/')[3]), version: 'v0', exists: true };
  else if (path === '/api/diaries') json = { dates: diaryDates };
  else if (path === '/api/actions' || path === '/api/schedule') json = path === '/api/actions' ? { tasks: rows, records: [] } : { tasks: rows };
  else if (path === '/api/plan-categories') json = { categories: [{ id: 'work', name: '工作', color: '#7bb4de', order: 0 }, { id: 'personal', name: '个人生活', color: '#c5a27e', order: 1 }] };
  else if (path === '/api/entities') json = { entities: [] };
  else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
  else if (path === '/api/weeks') json = { start: date, end: date, entries: diaryDates.map(d => ({ date: d, document: emptyDiary(d) })) };
  else if (path === '/api/plan-views') json = { views: [] };
  else if (path === '/api/quick-facts') json = { facts: [] };
  else if (path === '/api/tag-library') json = { tags: [] };
  else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
  else if (path === '/api/obsidian-devices') json = { devices: [] };
  else if (path === '/api/plan-window-order') json = { ids: [] };
  else if (path === '/api/export') json = { format: 'diary-backup', version: 1, diaries: [], settings: {} };
  await route.fulfill({ json });
});

await page.goto('http://127.0.0.1:4320/?storage=server');
await page.waitForTimeout(600);
console.log('DESKTOP BODY:', (await page.locator('body').innerText().catch(e => 'ERR ' + e.message)).slice(0, 200).replace(/\n/g, ' | '));
const nav = page.getByRole('navigation', { name: '主导航' });

// 桌面：日程两周视图
await nav.getByRole('button', { name: '日程', exact: true }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: 'qa/ui-refresh/desktop-plan.png' });

// 桌面：我的
await nav.getByRole('button', { name: '我的', exact: true }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: 'qa/ui-refresh/desktop-mine.png' });

// 移动端
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
mobile.setDefaultTimeout(10000);
await mobile.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname, method = req.method();
  let json = {};
  if (path === '/api/auth/me') json = { id: 1, username: 'hongcheng' };
  else if (path === '/api/social') json = { profile: { code: '88A8E7FDDA59', name: 'hongcheng' }, unreadNoticeCount: 0, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0, groups: [], organizations: [], organizationInvitations: [] };
  else if (path.startsWith('/api/diaries/') && method === 'GET') json = { document: emptyDiary(path.split('/')[3]), version: 'v0', exists: true };
  else if (path === '/api/diaries') json = { dates: diaryDates };
  else if (path === '/api/actions' || path === '/api/schedule') json = path === '/api/actions' ? { tasks: rows, records: [] } : { tasks: rows };
  else if (path === '/api/plan-categories') json = { categories: [{ id: 'work', name: '工作', color: '#7bb4de', order: 0 }, { id: 'personal', name: '个人生活', color: '#c5a27e', order: 1 }] };
  else if (path === '/api/entities') json = { entities: [] };
  else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
  else if (path === '/api/weeks') json = { start: date, end: date, entries: diaryDates.map(d => ({ date: d, document: emptyDiary(d) })) };
  else if (path === '/api/plan-views') json = { views: [] };
  else if (path === '/api/quick-facts') json = { facts: [] };
  else if (path === '/api/tag-library') json = { tags: [] };
  else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
  else if (path === '/api/obsidian-devices') json = { devices: [] };
  else if (path === '/api/plan-window-order') json = { ids: [] };
  else if (path === '/api/export') json = { format: 'diary-backup', version: 1, diaries: [], settings: {} };
  await route.fulfill({ json });
});
await mobile.goto('http://127.0.0.1:4320/?storage=server');
await mobile.waitForTimeout(600);
const mnav = mobile.getByRole('navigation', { name: '主导航' });
await mnav.getByRole('button', { name: '日程', exact: true }).tap();
await mobile.waitForTimeout(500);
await mobile.screenshot({ path: 'qa/ui-refresh/mobile-plan.png' });
await mnav.getByRole('button', { name: '日记', exact: true }).tap();
await mobile.waitForTimeout(500);
await mobile.screenshot({ path: 'qa/ui-refresh/mobile-diary.png' });
await mnav.getByRole('button', { name: '我的', exact: true }).tap();
await mobile.waitForTimeout(400);
await mobile.screenshot({ path: 'qa/ui-refresh/mobile-mine.png' });

console.log('DONE');
await browser.close();
