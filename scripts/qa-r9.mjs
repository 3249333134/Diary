// 第九轮：①原生提醒下拉+次数在触屏可选并随任务保存 ②编辑可改次数 ③AI 不可用时「AI 识别时间」不误填当前时间
import { chromium } from 'playwright-core';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';

const date = '2026-12-13';
const rows = [{ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id: 't1', title: '需求评审会', dueDate: date, dueTime: '10:30', category: 'work', reminderLead: 10 }) }];
const doc = d => emptyDiary(d);
const posts = [];
let parseMode = 'manual';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T02:30:00Z`) });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    if (path === '/api/actions' && method === 'POST') { posts.push(route.request().postDataJSON()); return route.fulfill({ json: { diary: { document: doc(date), version: 'v1', exists: true } } }); }
    if (path === '/api/capture/parse') {
      const draft = { id: 'p1', kind: 'plan', date, time: '10:30', content: '测试', description: '', entities: { people: [], places: [], activities: [], foods: [] }, tags: [] };
      return route.fulfill({ json: { drafts: [draft], today: date, timezone: 'Asia/Shanghai', mode: parseMode } });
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
    await route.fulfill({ json });
  });
  await page.goto('http://127.0.0.1:4320');
  await page.waitForTimeout(1500);
  return page;
}
const ok = (name, pass, detail = '') => console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);

// ① 创建表单：原生下拉 + 次数可选并保存
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  const lead = page.locator('select[aria-label="到点提醒"]').first();
  const count = page.locator('select[aria-label="提醒几次"]').first();
  ok('创建表单有原生到点提醒下拉', await lead.count() > 0);
  ok('创建表单有提醒几次下拉', await count.count() > 0);
  await page.locator('[aria-label="标题"]').first().fill('项目汇报');
  await lead.selectOption('30');
  await count.selectOption('3');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'qa/r9/reminder-row.png' });
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.waitForTimeout(1200);
  const created = posts.find(p => p.mode === 'create');
  ok('提醒提前量随任务保存', created?.task?.reminderLead === 30, JSON.stringify(created?.task?.reminderLead));
  ok('提醒次数随任务保存', created?.task?.reminderCount === 3, JSON.stringify(created?.task?.reminderCount));
  await page.close();
}
// ② 编辑弹窗：改提醒次数并保存
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '日程', exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.locator('.calendar-chip-copy').first().click();
  await page.waitForTimeout(900);
  const count = page.locator('select[aria-label="提醒几次"]').first();
  ok('编辑弹窗有提醒几次下拉', await count.count() > 0);
  await count.selectOption('5');
  await page.getByRole('button', { name: '保存' }).first().click();
  await page.waitForTimeout(1200);
  const update = posts.find(p => p.mode === 'update');
  ok('编辑保存提醒次数=5', update?.task?.reminderCount === 5, JSON.stringify(update?.task?.reminderCount));
  await page.close();
}
// ③ AI 不可用（mode=manual）时，AI 识别时间按钮不得用当前时间覆盖截止
{
  parseMode = 'manual';
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  const before = await page.locator('[data-create-field="date"] button').first().textContent().catch(() => '');
  await page.locator('[aria-label="标题"]').first().fill('下周天下午1点打麻将');
  await page.getByRole('button', { name: 'AI 识别整理' }).click();
  await page.waitForTimeout(1000);
  const after = await page.locator('[data-create-field="date"] button').first().textContent().catch(() => '');
  const msg = await page.locator('.plan-ai-deadline small').textContent().catch(() => '');
  ok('AI 不可用时截止时间保持不变', before === after, `前=${(before || '').trim()} 后=${(after || '').trim()}`);
  ok('提示 AI 未修改时间', (msg || '').includes('AI 暂不可用'), (msg || '').trim());
  await page.close();
}
await browser.close();
