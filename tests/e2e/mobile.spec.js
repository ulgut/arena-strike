import { test, expect, devices } from '@playwright/test';
import { boot, me, until } from './helpers.js';

const { defaultBrowserType, ...iphone } = devices['iPhone 13 landscape'];
test.use({ ...iphone });

test('mobile landscape: touch controls move, look, fire, pull the parachute and use the hotbar; portrait shows rotate prompt', async ({ page }) => {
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
  // hotbar: tapping a slot (through the touch layer) puts the grenade in hand; FIRE throws it
  const slot = await page.locator('.hotbar .hb-slot', { hasText: 'NADE' }).boundingBox();
  const gren0 = await page.evaluate(() => { const s = window.__fps.session; return s.game.players.get(s.localIds[0]).gren; });
  await touch('touchStart', [{ x: slot.x + slot.width / 2, y: slot.y + slot.height / 2, id: 4 }]); await touch('touchEnd', []);
  await expect.poll(() => page.evaluate(() => { const s = window.__fps.session; const p = s.game.players.get(s.localIds[0]); return p._hb && p._hb.held; })).toBe('gren');
  await expect(page.locator('.tbtn[data-b="fire"]')).toContainText('THROW');           // FIRE became the grenade's action button
  await touch('touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 5 }]); await page.waitForTimeout(150); await touch('touchEnd', []);
  await expect(page.locator('.tbtn[data-b="fire"]')).toContainText('FIRE');
  await expect.poll(() => page.evaluate(() => { const s = window.__fps.session; return s.game.players.get(s.localIds[0]).gren; })).toBe(gren0 - 1);
  await page.evaluate(() => document.fullscreenElement && document.exitFullscreen());
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate')).toBeVisible();
  expect(errors).toEqual([]);
});
