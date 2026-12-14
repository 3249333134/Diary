// 第十二轮：返回键逐层回退 + 日期时间滚轮显示星期
import { chromium } from 'playwright-core';
import { emptyDiary } from '../packages/contracts/dist/index.js';

const date = '2026-12-14'; // 周一
const doc = d => emptyDiary(d);
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
async function setup() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date(`${date}T03:57:00Z`) });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = {};
    if (path === '/api/auth/me') json = { id: 1, username: 'h' };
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
    else if (path === '/api/social') json = { profile: { code: 'QA', name: 'h' }, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0 };
    else if (path === '/api/social/events') return route.fulfill({ status: 204, body: '' });
    await route.fulfill({ json });
  });
  await page.goto('http://127.0.0.1:4320/?storage=server');
  await page.waitForTimeout(1400);
  return page;
}
let failures = 0;
const ok = (name, pass, detail = '') => { if (!pass) failures++; console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`); };
const back = async page => { await page.evaluate(() => window.history.back()); await page.waitForTimeout(350); };
const visible = async (page, selector) => (await page.locator(selector).count()) > 0 && await page.locator(selector).first().isVisible().catch(() => false);

{
  const page = await setup();
  // 打开新建日程弹窗
  await page.getByRole('button', { name: '新建日程或日记' }).first().click();
  await page.waitForTimeout(500);
  ok('新建弹窗已打开', await visible(page, '.creation-dialog'));

  // 打开日期时间滚轮（截止日期字段）
  const trigger = page.locator('[data-create-field="date"] button.glass-date-trigger').first();
  ok('找到截止日期选择器', await trigger.count() > 0);
  await trigger.click();
  await page.waitForTimeout(350);
  ok('滚轮弹层已打开', await visible(page, '.ios-picker-overlay'));

  const weekday = page.locator('.ios-picker-header .ios-picker-summary-time .ios-picker-weekday').first();
  const headerText = (await weekday.textContent().catch(() => '')) || '';
  ok('右上侧显示星期', /^周[一二三四五六日]$/.test(headerText.trim()), headerText.trim());
  ok('2026/12/14 是周一', headerText.trim() === '周一', headerText.trim());
  const box = await weekday.boundingBox();
  ok('星期位于弹层右上侧', !!box && box.x > 200, box ? `x=${Math.round(box.x)}` : 'no box');
  const daySubs = await page.locator('.ios-wheel-group[data-kind="date"] .ios-wheel-item small').allTextContents();
  ok('日期列下方不再显示星期', daySubs.length === 0, `${daySubs.length} 项`);
  ok('日期标题不再跟星期', !((await page.locator('.ios-picker-summary').first().textContent().catch(() => '')) || '').includes('周'), '标题独立');
  await page.screenshot({ path: 'qa/r12/weekday-picker.png' });

  // 滚动日期列：星期应随选中日期实时变化
  await page.evaluate(() => {
    const wheel = document.querySelector('.ios-wheel-group[data-kind="date"] .ios-wheel:nth-child(3)');
    if (wheel) { wheel.scrollTop = 15 * 40; wheel.dispatchEvent(new Event('scroll')); }
  });
  await page.waitForTimeout(500);
  const after = ((await page.locator('.ios-picker-weekday').first().textContent().catch(() => '')) || '').trim();
  const dateLabel = ((await page.locator('.ios-picker-summary').first().textContent().catch(() => '')) || '');
  ok('滚动到 16 日后标题同步为周三', dateLabel.includes('16日') && after === '周三', `${dateLabel.trim()} / ${after}`);

  // 逐层返回：先关滚轮，再关新建弹窗
  await back(page);
  ok('① 返回先关闭滚轮弹层', !await visible(page, '.ios-picker-overlay'));
  ok('① 新建弹窗仍在', await visible(page, '.creation-dialog'));
  await back(page);
  ok('② 再返回才关闭新建弹窗', !await visible(page, '.creation-dialog'));

  // 页面层级：日程 → 日记 → 返回回日程
  const pageAttr = () => page.locator('main.main-content').getAttribute('data-workspace');
  ok('当前在日程页', (await pageAttr()) === 'plan', await pageAttr());
  const diaryNav = page.locator('.workspace-footer button').filter({ hasText: '日记' }).first();
  await diaryNav.click();
  await page.waitForTimeout(500);
  ok('切到日记页', (await pageAttr()) !== 'plan', await pageAttr());
  await back(page);
  ok('③ 返回逐页回到日程', (await pageAttr()) === 'plan', await pageAttr());
  await back(page);
  ok('④ 已到主页面时不再跳出', (await pageAttr()) === 'plan', await pageAttr());
  ok('④ 显示「已到主页面」提示', await visible(page, '.back-exit-hint'));
  await page.screenshot({ path: 'qa/r12/back-root.png' });
  await page.close();
}

// timeOnly（仅时间）选择器也显示当天星期
{
  const page = await setup();
  await page.locator('.workspace-footer button').filter({ hasText: '日记' }).first().click();
  await page.waitForTimeout(500);
  await page.evaluate(() => window.document.dispatchEvent(new Event('diary-add-event')));
  await page.waitForTimeout(350);
  const t = page.locator('.event-time button.glass-date-trigger').first();
  ok('找到发生时间选择器', (await t.count()) > 0);
  if (await t.count()) {
    await t.click();
    await page.waitForTimeout(300);
    const text = ((await page.locator('.ios-picker-summary-time .ios-picker-weekday').first().textContent().catch(() => '')) || '').trim();
    ok('仅时间选择器也显示星期', text === '周一', text);
    await back(page);
    ok('时间滚轮可被返回键关闭', !await visible(page, '.ios-picker-overlay'));
  }
  await page.close();
}

await browser.close();
console.log(failures ? `\n✗ ${failures} 项失败` : '\n✓ 全部通过');
process.exit(failures ? 1 : 0);
