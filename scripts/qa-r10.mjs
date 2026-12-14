// 第十轮：①本地优先 App 的 AI 解析走云端匿名通道 ②截止时间识别正确 ③底部输入框固定高度 ④离线规则兜底不填当前时间
import { chromium } from 'playwright-core';
import { emptyDiary } from '../packages/contracts/dist/index.js';

const date = '2026-12-13';
const doc = d => emptyDiary(d);
let anonHits = 0, anonFail = false;
const aiDraft = { id: 'a1', kind: 'plan', date: '2026-12-14', time: '17:30', content: '回公司开会', description: '', entities: { people: [], places: [], activities: [], foods: [] }, tags: [] };
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T15:57:00Z`) }); // 本地 23:57
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname, method = route.request().method();
    if (path === '/api/capture/parse/anon') {
      anonHits++;
      if (anonFail) return route.abort('failed');
      return route.fulfill({ json: { drafts: [aiDraft], today: date, timezone: 'Asia/Shanghai', mode: 'ai', memoryCandidates: [], memoryMatches: {} } });
    }
    if (path === '/api/capture/parse') return route.fulfill({ json: { drafts: [], today: date, timezone: 'Asia/Shanghai', mode: 'manual' } });
    let json = {};
    if (path === '/api/social') json = { profile: { code: 'QA', name: 'h' }, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0 };
    else if (path === '/api/social/events') return route.fulfill({ status: 204, body: '' });
    else if (path === '/api/auth/me') json = { id: 1, username: 'h' };
    else if (path.startsWith('/api/diaries/')) json = { document: doc(path.split('/').pop()), version: 'v0', exists: true };
    else if (path === '/api/actions' && method === 'GET') json = { tasks: [], records: [] };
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
  await page.goto('http://127.0.0.1:4320/?storage=local');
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
const dueText = page => page.locator('[data-create-field="date"] button').first().textContent().catch(() => '');

// ① 云端 AI 通道 + 时间识别
{
  const page = await setup();
  ok('本地优先模式已启用', await page.evaluate(() => localStorage.getItem('diary-storage') === 'local'));
  await openPlan(page);
  const input = page.locator('textarea[aria-label="AI 输入"]');
  const h0 = (await input.boundingBox())?.height;
  await input.fill('明天下午五点半回公司开会');
  await input.press('Enter');
  await page.waitForTimeout(1500);
  ok('本地模式请求了云端 AI 匿名解析', anonHits > 0, `命中 ${anonHits} 次`);
  const msg = await page.locator('.creation-message, .creation-dialog [role=status]').first().textContent().catch(() => '');
  ok('不再提示 AI 暂不可用', !(msg || '').includes('AI 暂不可用'), (msg || '').trim().slice(0, 60));
  const due = (await dueText(page) || '').trim();
  ok('截止时间识别为 2026/12/14 17:30', due.includes('2026/12/14') && due.includes('17:30'), due);
  // ② 输入框固定高度
  await input.fill('这是一段很长的测试输入内容用来验证输入框不会随字数变高。'.repeat(8));
  await page.waitForTimeout(400);
  const h1 = (await input.boundingBox())?.height;
  ok('长文本下输入框高度不变', h0 === h1, `初始 ${h0} → 长文本 ${h1}`);
  await page.screenshot({ path: 'qa/r10/fixed-input.png' });
  await page.close();
}
// ③ 离线兜底：云端不可用时规则识别时间，不再把当前时间填成截止
{
  anonFail = true;
  const page = await setup();
  await openPlan(page);
  const input = page.locator('textarea[aria-label="AI 输入"]');
  const before = (await dueText(page) || '').trim();
  await input.fill('明天下午五点半回公司开会');
  await input.press('Enter');
  await page.waitForTimeout(1500);
  const due = (await dueText(page) || '').trim();
  ok('离线兜底识别为 2026/12/14 17:30', due.includes('2026/12/14') && due.includes('17:30'), `前=${before} 后=${due}`);
  ok('离线兜底未填当前时间 23:57', !due.includes('23:57'), due);
  await page.screenshot({ path: 'qa/r10/offline-fallback.png' });
  await page.close();
}
await browser.close();
