import { test, expect } from '@playwright/test';
import { boot, startSolo, me, until } from './helpers.js';

for (const [ins, map] of [['jeep', 'canyon'], ['tank', 'foundry'], ['boat', 'neon'], ['boat', 'foundry']]) {
  test(`${ins} insertion on ${map}: cinematic drive-in, then player drives, F bails out`, async ({ page }) => {
    const errors = await boot(page, { ins, map });
    await startSolo(page);
    await page.evaluate(() => { const s = window.__fps.session; for (const p of s.game.players.values()) if (p.isBot) p.protectUntil = 0; s.game.players.get(s.localIds[0]).maxHp = 1e6; s.game.players.get(s.localIds[0]).hp = 1e6; });
    const auto = await until(page, s => s.ride && s.ride.phase === 'auto', { timeout: 20_000 });
    expect(auto.ride.kind).toBe(ins);
    await expect(page.locator('.ridebar')).toContainText('INSERTION');
    const start = await until(page, s => s.ride && s.ride.phase === 'drive', { timeout: 90_000 });
    await expect(page.locator('.ridebar')).toContainText("YOU'RE DRIVING");
    await page.keyboard.down('KeyW'); await page.waitForTimeout(400);
    await page.keyboard.down('KeyD'); await page.waitForTimeout(800); await page.keyboard.up('KeyD');
    await page.waitForTimeout(1200);
    const moved = await me(page);
    await page.keyboard.up('KeyW');
    expect(Math.hypot(moved.vx - start.vx, moved.vz - start.vz)).toBeGreaterThan(2.5);
    await page.keyboard.press('KeyF');
    await until(page, s => !s.ride, { timeout: 5_000 });
    expect(errors).toEqual([]);
  });
}
