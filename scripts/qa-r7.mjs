// 第五轮：①创建表单有提醒选项且随任务保存 ②编辑计划可改提醒 ③AI 双草稿按用途隔离 ④完成写日记(automaticRecord)
import { chromium } from 'playwright-core';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';

const date = '2026-11-29';
const rows = [{ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id: 't1', title: '需求评审会', dueDate: date, dueTime: '10:30', category: 'work', important: true, urgent: true, reminderLead: 10 }) }];
const doc = d => emptyDiary(d);
const posts = [];
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T02:26:00Z`) });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === '/api/actions' && method === 'POST') { posts.push(route.request().postDataJSON()); return route.fulfill({ json: { diary: { document: doc(date), version: 'v1', exists: true } } }); }
    if (path === '/api/capture/parse') {
      return route.fulfill({ json: { drafts: [
        { id: 'p1', kind: 'plan', date: '2026-11-30', time: '15:00', content: '项目汇报', description: '', entities: { people: [], places: [], activities: [], foods: [] }, tags: [] },
        { id: 'p2', kind: 'facts', date, time: '', content: '项目汇报', description: '', entities: { people: [], places: [], activities: [], foods: [] }, tags: [] },
      ], today: date, timezone: 'Asia/Shanghai', mode: 'ai' } });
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

// ① 创建表单：提醒选项 + 选择「不提醒」后随任务创建
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  const reminder = page.locator('select[aria-label="到点提醒"]').first();
  ok('创建表单有到点提醒选项', await reminder.count() > 0);
  await page.locator('[aria-label="标题"]').first().fill('项目汇报');
  await reminder.selectOption('-1');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.waitForTimeout(1200);
  const created = posts.find(p => p.mode === 'create');
  ok('提醒设置随任务保存（不提醒=-1）', created?.task?.reminderLead === -1, JSON.stringify(created?.task?.reminderLead));
  await page.close();
}
// ② 编辑计划：改提醒为提前 30 分钟并保存
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '日程', exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.locator('.calendar-chip-copy').first().click();
  await page.waitForTimeout(900);
  const reminder = page.locator('select[aria-label="到点提醒"]').first();
  ok('编辑计划有到点提醒选项', await reminder.count() > 0, `当前值=${await reminder.inputValue().catch(() => '')}`);
  await reminder.selectOption('30');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '保存' }).first().click();
  await page.waitForTimeout(1200);
  const update = posts.find(p => p.mode === 'update');
  ok('编辑保存提醒=30 分钟', update?.task?.reminderLead === 30, JSON.stringify(update?.task?.reminderLead));
  await page.close();
}
// ③ AI 双草稿按用途隔离：日程页只出现日程草稿
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  await page.locator('textarea[aria-label="AI 输入"]').fill('明天下午三点项目汇报');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  const queue = await page.locator('.creation-modes button:has-text("AI草稿")').textContent().catch(() => '');
  ok('日程页解析只保留日程草稿', !!queue && queue.includes('1'), (queue || '').trim());
  await page.screenshot({ path: 'qa/r7/plan-only.png' });
  await page.close();
}
// ④ 勾选完成 → automaticRecord（服务端写日记，时间=完成时刻）
{
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '日程', exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.locator('.calendar-chip-check input').first().tap();
  await page.waitForTimeout(1200);
  const complete = posts.find(p => p.mode === 'complete');
  ok('勾选完成带 automaticRecord（写日记+当前时间）', !!complete && complete.automaticRecord === true, complete ? `completedAt 由服务端写入` : '未触发');
  await page.close();
}
await browser.close();
