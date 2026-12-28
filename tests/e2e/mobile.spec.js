import { test, expect, devices } from '@playwright/test';
import { boot, me, until } from './helpers.js';

const { defaultBrowserType, ...iphone } = devices['iPhone 13 landscape'];
test.use({ ...iphone });

test('mobile landscape: touch controls move, look, fire and pull the parachute; portrait shows rotate prompt', async ({ page }) => {
  const errors = await boot(page, { quality: null });
  expect(await page.evaluate(() => window.__fps.renderer.quality)).toBe('low');
  await page.locator('[data-go="setup"][data-mode="solo"]').tap();
  await page.locator('#btn-start').tap();
  await page.locator('#ctp-resume').tap();
  await expect(page.locator('#touch')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  await until(page, s => s.drop === 'free', { timeout: 40_000 });
  await page.locator('.tbtn[data-b="jump"]').tap();
  await until(page, s => s.drop === 'chute', { timeout: 10_000 });
  await until(page, s => !s.drop, { timeout: 90_000 });
  const vp = page.viewportSize();
  const a = await me(page);
  await touch('touchStart', [{ x: 120, y: vp.height - 90, id: 1 }]);
  await touch('touchMove', [{ x: 120, y: vp.height - 150, id: 1 }]);
  await page.waitForTimeout(1200);
  await touch('touchEnd', []);
  await touch('touchStart', [{ x: vp.width * 0.6, y: vp.height * 0.4, id: 2 }]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [{ x: vp.width * 0.6 + i * 15, y: vp.height * 0.4, id: 2 }]);
  await touch('touchEnd', []);
  const box = await page.locator('.tbtn[data-b="fire"]').boundingBox();
  await touch('touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 3 }]); await page.waitForTimeout(700); await touch('touchEnd', []);
  const b = await me(page);
  expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(1);
  expect(Math.abs(b.yaw - a.yaw)).toBeGreaterThan(0.1);
  expect(b.mag).toBeLessThan(30);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate')).toBeVisible();
  expect(errors).toEqual([]);
});
