import { chromium } from 'playwright-core';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = browser.contexts()[0].pages().find(p => p.url().includes('localhost')) || browser.contexts()[0].pages()[0];
const result = await page.evaluate(async () => {
  const mod = await import('./reminderCore.ts').catch(() => null);
  // 直接用 localStorage + 事件触发重排
  localStorage.setItem('diary.reminder.lead', '1440');
  window.dispatchEvent(new CustomEvent('diary-reminder-changed', { detail: { minutes: 1440 } }));
  return localStorage.getItem('diary.reminder.lead');
});
console.log('lead set:', result);
await browser.close();
