// 第十一轮：AI 识别升级为「整理整条日程」（标题/开始/截止/分类/清单/优先级/标签），以及主输入分析生成完整 AI 草稿
import { chromium } from 'playwright-core';
import { emptyDiary } from '../packages/contracts/dist/index.js';

const date = '2026-12-14';
const doc = d => emptyDiary(d);
const posts = [];
let anonFail = false;
const draftOf = (text) => {
  const base = { id: crypto.randomUUID(), kind: 'plan', description: '', entities: { people: [], places: [], activities: [], foods: [] }, tags: [], needsReview: false, reviewReason: '' };
  if (text.includes('回公司开会')) return { ...base, content: '回公司开会', date: '2026-12-15', time: '17:30', category: 'work', list: '工作', priority: 'high', tags: ['会议', '公司'] };
  if (text.includes('打麻将')) return { ...base, content: '打麻将', date: '2026-12-20', time: '13:00', category: 'life', list: '个人生活', priority: 'medium', tags: ['娱乐'] };
  return { ...base, content: '交周报', date: '2026-12-16', time: '15:00', list: '工作', tags: ['工作'] };
};
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup(storage = 'local') {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T03:57:00Z`) }); // 本地 11:57
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    if (path === '/api/capture/parse/anon') {
      if (anonFail) return route.abort('failed');
      const text = (route.request().postDataJSON()?.text || '');
      return route.fulfill({ json: { drafts: [draftOf(text)], today: date, timezone: 'Asia/Shanghai', mode: 'ai', memoryCandidates: [], memoryMatches: {} } });
    }
    if (path === '/api/capture/parse') {
      if (anonFail) return route.fulfill({ json: { drafts: [], today: date, timezone: 'Asia/Shanghai', mode: 'manual' } });
      const text = (route.request().postDataJSON()?.text || '');
      return route.fulfill({ json: { drafts: [draftOf(text)], today: date, timezone: 'Asia/Shanghai', mode: 'ai', memoryCandidates: [], memoryMatches: {} } });
    }
    if (path === '/api/actions' && method === 'POST') { posts.push(route.request().postDataJSON()); return route.fulfill({ json: { diary: { document: doc(date), version: 'v1', exists: true } } }); }
    let json = {};
    if (path === '/api/social') json = { profile: { code: 'QA', name: 'h' }, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0 };
    else if (path === '/api/social/events') return route.fulfill({ status: 204, body: '' });
    else if (path === '/api/auth/me') json = { id: 1, username: 'h' };
    else if (path.startsWith('/api/diaries/')) json = { document: doc(path.split('/').pop()), version: 'v0', exists: true };
    else if (path === '/api/actions') json = { tasks: [], records: [] };
    else if (path === '/api/schedule') json = { tasks: [] };
    else if (path === '/api/plan-categories') json = { categories: [] };
    else if (path === '/api/weeks') json = { start: date, end: date, entries: [] };
    else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
    else if (path === '/api/obsidian-devices') json = { devices: [] };
    else if (path === '/api/entities') json = { entities: [] };
    else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
    else if (path === '/api/quick-facts') json = { facts: [] };
    await route.fulfill({ json });
  });
  await page.goto(`http://127.0.0.1:4320/?storage=${storage}`);
  await page.waitForTimeout(1500);
  return page;
}
const ok = (name, pass, detail = '') => console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
async function openPlan(page) {
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(900);
  const seg = page.locator('.creation-header .glass-segments button:has-text("日程")');
  if (await seg.count()) await seg.click();
  await page.waitForTimeout(600);
}
const field = (page, name) => page.locator(`[data-create-field="${name}"] button`).first().textContent().catch(() => '');

// ① 手动草稿上点「AI 识别整理」→ 整条日程字段被回填并随创建保存
{
  const page = await setup('server');
  await openPlan(page);
  await page.locator('[aria-label="标题"]').first().fill('明天下午五点半回公司开会');
  await page.getByRole('button', { name: 'AI 识别整理' }).click();
  await page.waitForTimeout(1200);
  ok('标题被 AI 整理（剥离时间词）', await page.locator('[aria-label="标题"]').first().inputValue() === '回公司开会', await page.locator('[aria-label="标题"]').first().inputValue());
  const due = (await field(page, 'date') || '').trim(), start = (await field(page, 'startDate') || '').trim();
  ok('截止识别为 2026/12/15 17:30', due.includes('2026/12/15') && due.includes('17:30'), due);
  ok('开始时间对齐、不再是当前时间', start.includes('2026/12/15') && start.includes('17:30'), start);
  const msg = await page.locator('.plan-ai-deadline small').textContent().catch(() => '');
  ok('提示包含标题/分类/清单/标签', ['标题', '分类', '清单', '标签'].every(k => (msg || '').includes(k)), (msg || '').trim());
  await page.screenshot({ path: 'qa/r11/ai-organize.png' });
  const submit = page.locator('.creation-submit');
  console.log('[debug] submit text=', (await submit.textContent()).trim(), 'disabled=', await submit.isDisabled());
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.waitForTimeout(1200);
  console.log('[debug] error=', (await page.locator('.creation-error').textContent().catch(() => '') || '').trim(), 'posts=', posts.length);
  const created = posts.find(p => p.mode === 'create');
  ok('分类/清单/优先级/标签随任务保存', created?.task?.category === 'work' && created?.task?.list === '工作' && created?.task?.priority === 'high' && created?.task?.tags?.includes('会议'), JSON.stringify({ category: created?.task?.category, list: created?.task?.list, priority: created?.task?.priority, tags: created?.task?.tags }));
  ok('创建时开始=截止时间', created?.task?.startDate === created?.task?.dueDate && created?.task?.startTime === created?.task?.dueTime, `${created?.task?.startDate} ${created?.task?.startTime}`);
  await page.close();
}
// ② 主输入框分析生成完整 AI 草稿
{
  const page = await setup();
  await openPlan(page);
  const input = page.locator('textarea[aria-label="AI 输入"]');
  await input.fill('下周末下午一点打麻将');
  await input.press('Enter');
  await page.waitForTimeout(1500);
  ok('AI 草稿标题为整理后内容', await page.locator('[aria-label="标题"]').first().inputValue() === '打麻将', await page.locator('[aria-label="标题"]').first().inputValue());
  const due = (await field(page, 'date') || '').trim();
  ok('AI 草稿截止 2026/12/20 13:00', due.includes('2026/12/20') && due.includes('13:00'), due);
  const draftLabel = await page.locator('.creation-modes button').nth(1).textContent().catch(() => '');
  ok('无「AI 暂不可用」提示', !(await page.locator('.creation-message').textContent().catch(() => '') || '').includes('AI 暂不可用'), (draftLabel || '').trim());
  await page.close();
}
// ③ AI 不可用时不动内容
{
  anonFail = true;
  const page = await setup();
  await openPlan(page);
  const before = (await field(page, 'date') || '').trim();
  await page.locator('[aria-label="标题"]').first().fill('明天下午五点半回公司开会');
  await page.getByRole('button', { name: 'AI 识别整理' }).click();
  await page.waitForTimeout(1200);
  const msg = await page.locator('.plan-ai-deadline small').textContent().catch(() => '');
  ok('AI 不可用时提示且不改标题', (msg || '').includes('AI 暂不可用') && await page.locator('[aria-label="标题"]').first().inputValue() === '明天下午五点半回公司开会', (msg || '').trim());
  ok('AI 不可用时截止时间不变', before === (await field(page, 'date') || '').trim(), `${before} → ${(await field(page, 'date') || '').trim()}`);
  await page.close();
}
await browser.close();
