import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';

const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
await mkdir('qa/card-density', { recursive: true });
const page = await browser.newPage({ viewport: { width: 652, height: 1080 } });
page.setDefaultTimeout(10000);
await page.goto('http://127.0.0.1:4320/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);

const measure = async (label, selector) => {
  const info = await page.evaluate(sel => {
    const nodes = [...document.querySelectorAll(sel)].slice(0, 12);
    return nodes.map(n => Math.round(n.getBoundingClientRect().height));
  }, selector);
  console.log(label, JSON.stringify(info));
};

// 默认两周视图
await measure('两周视图 日历卡片高度', '.timeline-timed-cell .calendar-chip');
await measure('两周视图 每日行高', '.calendar-timeline-row');
const canvas = await page.evaluate(() => {
  const el = document.querySelector('.calendar-scroll');
  return el ? { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight } : null;
});
console.log('两周视图 画布可滚动情况', JSON.stringify(canvas), '(scrollHeight<=clientHeight 表示一屏看完)');
await page.screenshot({ path: 'qa/card-density/two-week.png', fullPage: false });

// 月视图
await page.getByRole('button', { name: '月', exact: true }).click();
await page.waitForTimeout(600);
await measure('月视图 当日列表卡片高度', '.calendar-month-layout .calendar-chip');
await page.screenshot({ path: 'qa/card-density/month.png', fullPage: false });

// 列表视图
await page.getByRole('button', { name: '列表', exact: true }).click();
await page.waitForTimeout(600);
await measure('列表视图 卡片高度', '.plan-list-view .plan-card');
await page.screenshot({ path: 'qa/card-density/list.png', fullPage: false });

await browser.close();
