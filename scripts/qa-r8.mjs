// 第六轮补充：日程页识别不出日程时不再报错拦截——①只识别出日记类→转日程 ②识别为空→原文兜底 ③切手动清红字
import { chromium } from 'playwright-core';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';

const date = '2026-11-29';
const rows = [{ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id: 't1', title: '需求评审会', dueDate: date, dueTime: '10:30', category: 'work' }) }];
const doc = d => emptyDiary(d);
let parseResponse = null;
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T02:26:00Z`) });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === '/api/capture/parse') {
      if (!parseResponse) return route.fulfill({ json: { drafts: [], today: date, timezone: 'Asia/Shanghai', mode: 'ai' } });
      return route.fulfill({ json: { drafts: parseResponse, today: date, timezone: 'Asia/Shanghai', mode: 'ai' } });
    }
    if (path === '/api/actions' && method === 'POST') return route.fulfill({ json: { diary: { document: doc(date), version: 'v1', exists: true } } });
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
const factsOnly = [{ id: 'p2', kind: 'facts', date, time: '', content: 'ai剪辑编写代码', description: '', entities: { people: [], places: [], activities: [], foods: [] }, tags: [] }];

// ① 只识别出日记类 → 转成日程草稿，不报错
{
  parseResponse = factsOnly;
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  await page.locator('textarea[aria-label="AI 输入"]').fill('ai剪辑编写代码');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  const errText = await page.locator('.creation-error, [class*="error"]').first().textContent().catch(() => '');
  const queue = await page.locator('.creation-modes button:has-text("AI草稿")').textContent().catch(() => '');
  ok('只识别出日记类→转为日程草稿', !!queue && queue.includes('1'), (queue || '').trim());
  ok('无红字报错', !(errText || '').includes('没有识别出日程'), (errText || '').trim().slice(0, 40));
  const title = await page.locator('[aria-label="标题"]').first().inputValue().catch(() => '');
  ok('草稿标题为原文', title === 'ai剪辑编写代码', title);
  const start = await page.locator('[data-create-field="startDate"]').first().textContent().catch(() => '');
  ok('开始时间默认填充', (start || '').includes('10:26'), (start || '').trim().slice(0, 60));
  await page.close();
}
// ② AI 返回空草稿 → 原文兜底成日程
{
  parseResponse = null;
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
  await page.locator('textarea[aria-label="AI 输入"]').fill('随便记一件事');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  const errText = await page.locator('.creation-error, [class*="error"]').first().textContent().catch(() => '');
  const queue = await page.locator('.creation-modes button:has-text("AI草稿")').textContent().catch(() => '');
  ok('AI 返回空→原文兜底成日程草稿', !!queue && queue.includes('1'), (queue || '').trim());
  ok('无红字报错', !(errText || '').includes('没有识别出日程'), (errText || '').trim().slice(0, 40));
  await page.screenshot({ path: 'qa/r8/fallback.png' });
  await page.close();
}
// ③ 出错后切「手动填写」→ 红字清空
{
  parseResponse = factsOnly;
  const page = await setup(390, 844);
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  await page.locator('.creation-header .glass-segments button:has-text("日程")').click();
  await page.waitForTimeout(600);
  // 用一个非 plan 请求模拟旧版报错场景：直接在日记用途下解析空内容会 catch；这里验证切用途清错
  await page.locator('textarea[aria-label="AI 输入"]').fill('ai剪辑编写代码');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  const seg2 = page.locator('.creation-header .glass-segments button:has-text("日记")');
  if (await seg2.count()) await seg2.click();
  await page.waitForTimeout(600);
  const errText = await page.locator('.creation-error, [class*="error"]').first().textContent().catch(() => '');
  ok('切换用途后红字清空', !(errText || '').includes('没有识别出日程'), (errText || '').trim().slice(0, 40));
  await page.close();
}
await browser.close();
