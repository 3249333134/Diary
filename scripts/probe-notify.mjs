import { chromium } from 'playwright-core';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = browser.contexts()[0].pages().find(p => p.url().includes('localhost')) || browser.contexts()[0].pages()[0];
await page.waitForTimeout(1500);
console.log('url:', page.url());
// 打开新建（默认落在当前页面的创建类型）
await page.locator('[aria-label="新建日程或日记"], .global-navigation button[aria-label*="新建"], button[aria-label*="创建"]').first().click({ timeout: 6000 }).catch(async e => {
  console.log('trigger fallback:', e.message.split('\n')[0]);
});
await page.waitForTimeout(800);
// 选「日程」类型
const planSeg = page.locator('.creation-header .glass-segments button:has-text("日程")');
if (await planSeg.count()) { await planSeg.click(); await page.waitForTimeout(500); }
// 填标题
const title = page.locator('[data-create-field="content"]').first();
await title.fill('提醒链路实测');
await page.waitForTimeout(300);
// 打开截止时间 → 选时间（分钟=当前+2）
await page.locator('[aria-label="截止时间"]').first().click();
await page.waitForTimeout(600);
const now = new Date();
const targetHour = (now.getHours() + (now.getMinutes() + 2 >= 60 ? 1 : 0)) % 24;
const targetMinute = (now.getMinutes() + 2) % 60;
const pad = n => String(n).padStart(2, '0');
// 点击滚轮里的目标项（点击即滚动对齐）
await page.locator('.ios-wheel-group[data-kind=date] .ios-wheel').nth(2).locator(`.ios-wheel-item`, { hasText: /^\d+日$/ }).filter({ hasText: new RegExp(`^${Number(now.getDate())}日$`) }).click().catch(()=>{});
await page.locator('.ios-wheel-group[data-kind=time] .ios-wheel').nth(0).locator(`.ios-wheel-item:text-is("${pad(targetHour)}")`).click();
await page.waitForTimeout(300);
await page.locator('.ios-wheel-group[data-kind=time] .ios-wheel').nth(1).locator(`.ios-wheel-item:text-is("${pad(targetMinute)}")`).click();
await page.waitForTimeout(400);
await page.locator('.ios-picker-footer .save-button, .ios-picker-action.save-button').first().click();
await page.waitForTimeout(600);
console.log('hint:', await page.locator('.plan-reminder-hint').first().textContent().catch(() => null));
await page.screenshot({ path: 'qa/r5/native-create.png' });
// 点创建
await page.locator('.creation-submit').click();
await page.waitForTimeout(2500);
console.log('created. now wait for heads-up...');
await browser.close();
