// 四项改动验收：周视图移除 / 日期时间同屏 / 滑动翻页 / 到点提醒弹窗
import { chromium } from 'playwright-core';
import { emptyDiary, todoSchema } from '../packages/contracts/dist/index.js';

const date = '2026-11-19';
const shift = n => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = (id, title, due, time, important, urgent, extra = {}) => ({
  date, version: 'v0', sourceExists: false, completionExists: false,
  task: todoSchema.parse({ id, title, dueDate: due, dueTime: time, category: 'work', important, urgent, ...extra }),
});
const rows = [
  T('t1', '需求评审会', date, '21:58', true, true),
  T('t2', '周报整理', date, '23:00', true, false),
  T('t3', '体检预约', shift(1), '14:00', false, true),
  T('t4', '读书笔记', shift(3), '', false, false),
  T('t5', '已完成事项', shift(-2), '11:00', true, true, { done: true, status: 'done' }),
];
const doc = d => emptyDiary(d);

async function mock(page) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = {};
    if (path === '/api/social') json = { profile: { code: 'ABCDEF123456', name: 'hongcheng' }, friends: [], requests: [], invitations: [], windows: [], notices: [], cursor: 0 };
    else if (path === '/api/social/events') return route.fulfill({ status: 204, body: '' });
    else if (path === '/api/auth/me') json = { id: 1, username: 'hongcheng' };
    else if (path.startsWith('/api/diaries/')) json = { document: doc(path.split('/').pop()), version: 'v0', exists: true };
    else if (path === '/api/actions') json = { tasks: rows, records: [] };
    else if (path === '/api/schedule') json = { tasks: rows };
    else if (path === '/api/plan-categories') json = { categories: [{ id: 'work', name: '工作', color: '#7bb4de', order: 0 }] };
    else if (path === '/api/entities') json = { entities: [] };
    else if (path === '/api/tags') json = { tags: { person: [], place: [], activity: [], food: [], thing: [] } };
    else if (path === '/api/weeks') json = { start: date, end: date, entries: [{ date, document: doc(date) }] };
    else if (path === '/api/plan-views') json = { views: [] };
    else if (path === '/api/quick-facts') json = { facts: [] };
    else if (path === '/api/tag-library') json = { tags: [] };
    else if (path === '/api/personal-memory') json = { version: 'v0', records: [], candidates: [], pending: 0, failed: 0 };
    else if (path === '/api/obsidian-devices') json = { devices: [] };
    else if (path === '/api/plan-settings') json = { settings: {} };
    await route.fulfill({ json });
  });
}

const out = {};
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });

async function open(width, height, name) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.clock.install({ time: new Date(`${date}T13:50:00+08:00`) });
  await mock(page);
  await page.goto('http://127.0.0.1:4320');
  await page.waitForTimeout(1400);
  out[`${name}.errors`] = errs.slice(0, 3);
  return { page, ctx };
}

// ── ① 桌面端：周视图入口与日期时间同屏 ──
{
  const { page } = await open(1280, 900, 'desk');
  out['desk.landing'] = await page.evaluate(() => document.querySelector('.app-shell')?.dataset.mainPage || '');
  const viewSwitch = await page.locator('.plan-view-switch').innerText().catch(() => '');
  out['desk.viewSwitchText'] = viewSwitch.replace(/\s+/g, ' ').trim();
  out['desk.noWeekInSwitch'] = !/^周$|(^|\s)周(\s|$)/.test(viewSwitch) || !viewSwitch.includes('周\n');
  out['desk.noWeekNav'] = !(await page.getByRole('button', { name: '周日程', exact: true }).count());
  await page.screenshot({ path: 'qa/r4/desk-plan.png' });

  // 筛选弹层里的提醒提前量
  const filterBtn = page.locator('.plan-main-toolbar button[aria-label*="筛选"], .plan-main-toolbar button:has-text("筛选")').first();
  if (await filterBtn.count()) { await filterBtn.click(); await page.waitForTimeout(500); out['desk.reminderSection'] = await page.locator('text=到点提醒').count() > 0; await page.screenshot({ path: 'qa/r4/desk-filters.png' }); await page.keyboard.press('Escape'); await page.waitForTimeout(400); }

  // 打开任务编辑 → 截止时间滚轮
  const row = page.locator('.calendar-timeline-row .calendar-chip, .calendar-chip').first();
  if (await row.count()) {
    await row.click(); await page.waitForTimeout(900);
    const dialogVisible = await page.locator('.plan-edit-dialog, [role=dialog]').first().isVisible().catch(() => false);
    out['desk.editDialog'] = dialogVisible;
    const trigger = page.locator('[aria-label="截止时间"]').first();
    if (await trigger.count()) {
      await trigger.click(); await page.waitForTimeout(600);
      const boxes = await page.locator('.ios-wheel-group .ios-wheel').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
      out['desk.wheelCount'] = boxes.length;
      out['desk.wheelsSameRow'] = boxes.length >= 5 && new Set(boxes).size === 1;
      out['desk.noModeTabs'] = await page.locator('.ios-picker-mode').count() === 0;
      await page.screenshot({ path: 'qa/r4/desk-datetime.png' });
    }
  }
}

// ── ② 手机端：月视图滑动翻页 ──
{
  const { page, ctx } = await open(390, 844, 'mob');
  await page.getByRole('button', { name: '月', exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(800);
  const before = await page.locator('.plan-period-label, .plan-main-toolbar').first().innerText().catch(() => '');
  out['mob.monthLabelBefore'] = before.replace(/\s+/g, ' ').slice(0, 40);
  const cdp = await ctx.newCDPSession(page);
  const box = await page.locator('.calendar-scroll').first().boundingBox();
  if (box) {
    const y = Math.round(box.y + box.height / 2), x0 = Math.round(box.x + box.width * 0.75), x1 = Math.round(box.x + box.width * 0.2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(x0 + (x1 - x0) * i / 8), y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(900);
    const after = await page.locator('.plan-period-label, .plan-main-toolbar').first().innerText().catch(() => '');
    out['mob.monthLabelAfter'] = after.replace(/\s+/g, ' ').slice(0, 40);
    out['mob.swiped'] = out['mob.monthLabelBefore'] !== out['mob.monthLabelAfter'];
  }
  await page.screenshot({ path: 'qa/r4/mob-month-after-swipe.png' });

  // 提醒弹窗
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('diary-reminder-fired', { detail: { key: 't1@' + new Date().toISOString().slice(0, 10) + 'T21:58', taskId: 't1', title: '需求评审会', date: new Date().toISOString().slice(0, 10), time: '21:58' } })));
  await page.waitForTimeout(600);
  out['mob.reminderVisible'] = await page.locator('.reminder-dialog').isVisible().catch(() => false);
  await page.screenshot({ path: 'qa/r4/mob-reminder.png' });
}

console.log(JSON.stringify(out, null, 1));
await browser.close();
