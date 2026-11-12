// 验证「我的 · 小票夹」当月总览的渲染效果
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
page.setDefaultTimeout(15000);
await page.goto('http://127.0.0.1:4320/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
await page.getByRole('button', { name: '我的' }).first().click();
await page.waitForTimeout(2500);
const grid = page.locator('.receipt-month-grid');
const info = await grid.count() ? await page.evaluate(() => {
  const cells = [...document.querySelectorAll('.receipt-day-cell')];
  const on = cells.filter(c => c.querySelectorAll('.q-dot.on').length);
  const multi = cells.filter(c => c.querySelectorAll('.q-dot.on').length > 1);
  return {
    cells: cells.length,
    litDays: on.length,
    multiColorDays: multi.length,
    sample: on.slice(0, 4).map(c => ({
      day: c.getAttribute('title'),
      colors: [...c.querySelectorAll('.q-dot.on')].map(d => d.style.background),
    })),
    legend: document.querySelector('.receipt-month-legend')?.textContent,
  };
}) : null;
console.log(JSON.stringify(info, null, 1));
await page.screenshot({ path: 'qa/receipt-overview.png', clip: { x: 0, y: 0, width: 420, height: 900 } });
const card = page.locator('.account-section', { hasText: '小票夹' });
await card.screenshot({ path: 'qa/receipt-overview-card.png' });
await browser.close();
