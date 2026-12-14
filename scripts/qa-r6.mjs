// 第四轮回归：①日程创建默认开始时间=当前时间 ②创建成功后留在日程页 ③滚轮单项不换行 ④点卡片标题仍可编辑
import { chromium } from 'playwright-core';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';

const date = '2026-11-26';
const shift = n => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = (id, title, due, time) => ({ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id, title, dueDate: due, dueTime: time, category: 'work', important: true, urgent: true }) });
const rows = [T('t1', '需求评审会', date, '10:30'), T('t2', '周报整理', shift(1), '14:00')];
const doc = d => emptyDiary(d);
let planCreated = 0;
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T02:26:00Z`) }); // 本地 10:26
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === '/api/actions' && method === 'POST') {
      const body = route.request().postDataJSON();
      if (body.mode === 'create' && body.task?.status === 'todo') { planCreated++; rows.push({ date, version: 'v0', sourceExists: false, completionExists: false, task: body.task }); }
      return route.fulfill({ json: { diary: { document: doc(date), version: 'v1', exists: true } } });
    }
    if (path === '/api/capture/parse') {
      return route.fulfill({ json: { drafts: [{ id: 'p1', kind: 'plan', date: '2026-11-30', time: '15:00', content: '项目汇报', description: '', entities: { people: [], places: [], activities: [], foods: [] }, tags: [] }], today: date, timezone: 'Asia/Shanghai', mode: 'ai' } });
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
  return page;
}
const ok = (name, pass, detail = '') => console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);

// ① 手机端新建日程：开始时间默认当前时间；滚轮单行
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  const startTrigger = page.locator('[aria-label="开始时间"]').first();
  const startText = (await startTrigger.textContent())?.trim() || '';
  ok('开始时间默认当前时间', startText.includes('2026/11/26') && startText.includes('10:26'), startText);
  await page.locator('[aria-label="截止时间"]').first().click();
  await page.waitForTimeout(800);
  const heights = await page.locator('.ios-wheel-item').evaluateAll(els => [...new Set(els.map(e => e.clientHeight))]);
  const wraps = await page.locator('.ios-wheel-item').evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth + 1).length);
  ok('滚轮行高统一 40px', heights.length === 1 && heights[0] === 40, JSON.stringify(heights));
  ok('滚轮无文字溢出换行', wraps === 0, `溢出 ${wraps} 项`);
  await page.screenshot({ path: 'qa/r6/wheel-390.png' });
  await page.locator('.ios-picker-footer button:has-text("取消")').click();
  await page.waitForTimeout(400);
  // ② 创建后留在日程页
  await page.locator('[aria-label="标题"]').first().fill('项目汇报');
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.waitForTimeout(1500);
  const mainPage = await page.locator('.app-shell').getAttribute('data-main-page');
  ok('创建日程后停留在日程页', mainPage === 'plan', `data-main-page=${mainPage}`);
  const toast = await page.locator('.creation-toast').textContent().catch(() => '');
  ok('创建提示出现', !!toast && toast.includes('已创建'), (toast || '').trim());
  await page.close();
}
// ③ 点卡片标题仍打开编辑（勾选改动无回归）
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '日程', exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.locator('.calendar-chip-copy').first().click();
  await page.waitForTimeout(900);
  const dialog = await page.locator('[role=dialog]:visible').count();
  ok('点卡片仍打开编辑', dialog > 0, `dialogs=${dialog}`);
  await page.close();
}
// ④ AI 识别时间按钮出现在创建表单
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  await page.locator('[aria-label="标题"]').first().fill('周五下午三点项目汇报');
  const aiBtn = page.getByRole('button', { name: 'AI 识别时间' });
  ok('AI 识别时间按钮存在', await aiBtn.count() > 0);
  await aiBtn.click();
  await page.waitForTimeout(900);
  const msg = await page.locator('.plan-ai-deadline small').first().textContent().catch(() => '');
  ok('AI 识别填入截止时间', !!msg && msg.includes('11-30'), (msg || '').trim());
  await page.screenshot({ path: 'qa/r6/ai-deadline.png' });
  await page.close();
}
console.log('planCreated:', planCreated);
await browser.close();
