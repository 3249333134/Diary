import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { emptyDiary, todoSchema } from '../../packages/contracts/dist/index.js';
const date = '2026-11-04';
const shift = n => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const T = (id, title, due, time, important, urgent, extra = {}) => ({ date, version: 'v0', sourceExists: false, completionExists: false, task: todoSchema.parse({ id, title, dueDate: due, dueTime: time, category: 'work', important, urgent, ...extra }) });
const rows = [
  T('t1', '重要且紧急的发布', shift(-1), '09:00', true, true),
  T('t2', '重要不紧急的季度规划', shift(1), '14:00', true, false),
  T('t3', '不重要但紧急的临时会议', date, '18:00', false, true),
  T('t4', '都不急的杂事', shift(2), '', false, false),
  T('t5', '已完成的评审', shift(-2), '11:00', true, true, { done: true, status: 'done' }),
];
const doc = (d = date) => emptyDiary(d);

async function sampleRecords(p) {
  await p.route('**/api/**', async route => {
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
    await route.fulfill({ json });
  });
}
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const login = await browser.newPage();
  await login.goto('http://127.0.0.1:4320/');
  await login.locator('.login-aside').waitFor();
  assert((await login.locator('.login-aside').evaluate(el=>getComputedStyle(el).backgroundImage)).includes('rgb(255, 255, 255)'));
  await login.screenshot({path:fileURLToPath(new URL('./login.png',import.meta.url))});
  await login.close();
  for (const width of [375,624,768,1280,1440]) {
    for (const theme of ['light','dark']) {
      const page = await browser.newPage({ viewport: { width, height: width===624 ? 480 : 820 } });
      await page.addInitScript(t => localStorage.setItem('diary.theme', t), theme);
      await sampleRecords(page);

      await page.goto('http://127.0.0.1:4320/');
      for (const name of ['日程','日记','通讯','我的']) {
        await page.locator('.global-navigation').getByRole('button', {name,exact:true}).click();
        const header = page.locator('.workspace-toolbar:visible,.social-heading:visible').first();
        await header.waitFor();
        await page.waitForTimeout(350);
        const finish = await header.evaluate(el=>getComputedStyle(el).backgroundImage);
        const surface = theme==='light'?'rgb(255, 255, 255)':'rgb(35, 36, 43)';
        assert(finish.includes(surface) || await header.evaluate((el,color)=>getComputedStyle(el).backgroundColor===color,surface));
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
        const nav = await page.locator('.global-navigation').boundingBox();
        assert(nav.y>=0 && nav.y+nav.height<=page.viewportSize().height+1);
        if(name==='日程') {
          const buttons = await page.locator('.plan-search-actions button:visible').all();
          if(buttons.length) {
            const [a,b]=await Promise.all(buttons.map(btn=>btn.boundingBox()));
            assert(a.width===b.width && a.height===b.height && a.height>=44 && a.x+a.width<b.x);
          }
        }
        await page.screenshot({path:fileURLToPath(new URL(`./${width}-${theme}-${name}.png`, import.meta.url))});
        if(name==='日程') {
          await page.getByRole('button',{name:'新建日程或日记'}).click();
          const pair=page.locator('.creation-time-pair');
          await pair.waitFor();
          await page.waitForFunction(()=>{const el=document.querySelector('.creation-overlay');return el && el.contains(document.elementFromPoint(innerWidth/2,20)) && getComputedStyle(el).opacity==='1';});
          const start=await pair.locator('[data-create-field=startDate]').boundingBox();
          const due=await pair.locator('[data-create-field=date]').boundingBox();
          assert(start.x>=0 && due.x+due.width<=width+1);
          await page.screenshot({path:fileURLToPath(new URL(`./${width}-${theme}-新增.png`, import.meta.url))});
          await page.keyboard.press('Escape');
          await pair.waitFor({state:'hidden'});
        }
      }
      console.log(width,theme,'四个工作区通过');
      await page.close();
    }
  }
} finally { await browser.close(); }



