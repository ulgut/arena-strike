import { test, expect } from '@playwright/test';
import { boot, startSolo, me, until, land, recordEvents, events } from './helpers.js';

test('helicopter insertion: cabin -> ramp/jump off -> skydive -> SPACE pulls chute -> land', async ({ page }) => {
  const errors = await boot(page, { ins: 'heli' });
  await startSolo(page);
  await until(page, s => s.drop === 'heli');
  await expect(page.locator('.dropbar')).toContainText('HELICOPTER');
  await expect(page.locator('.vhud')).toHaveClass(/cine/);
  await until(page, s => s.drop === 'exit' || s.drop === 'free');
  await until(page, s => s.drop === 'free');
  await expect(page.locator('.dropbar')).toContainText('SPACE');
  const high = await me(page);
  await page.keyboard.press('Space');
  const chute = await until(page, s => s.drop === 'chute', { timeout: 10_000 });
  expect(chute.y).toBeGreaterThan(high.y - 40);   // pulled well above the auto-deploy height
  await until(page, s => !s.drop, { timeout: 90_000 });
  expect(errors).toEqual([]);
});

test('combat basics: fire, reload, hold-to-aim, crouch, grenade, camera, comms, emote, scoreboard', async ({ page }) => {
  await boot(page);
  await startSolo(page);
  await land(page, [10, 10]);
  await recordEvents(page);

  const m0 = (await me(page)).mag;
  await page.keyboard.down('KeyF'); await page.waitForTimeout(600); await page.keyboard.up('KeyF');
  expect((await until(page, s => s.mag < m0)).mag).toBeLessThan(m0);

  await page.keyboard.press('KeyR');
  await until(page, s => s.reloading);
  await until(page, s => !s.reloading && s.mag === 30, { timeout: 15_000 });

  await page.keyboard.down('KeyE');
  await until(page, s => s.zoom, { timeout: 5_000 });
  await page.keyboard.up('KeyE');
  await until(page, s => !s.zoom, { timeout: 5_000 });

  await page.keyboard.press('KeyC');
  await until(page, s => s.crouch, { timeout: 5_000 });
  await page.keyboard.press('KeyC');
  await until(page, s => !s.crouch, { timeout: 5_000 });

  await page.keyboard.press('KeyG');
  await until(page, s => s.gren === 1, { timeout: 5_000 });
  await expect.poll(async () => (await events(page, 'boom')).length, { timeout: 15_000 }).toBeGreaterThan(0);

  await page.keyboard.press('KeyV');
  await expect.poll(async () => (await events(page, 'camera')).length).toBe(1);

  const hold = process.env.CI ? 1500 : 200;
  await page.keyboard.down('KeyT'); await page.waitForTimeout(hold); await page.keyboard.press('Digit1'); await page.waitForTimeout(hold); await page.keyboard.up('KeyT');
  await expect(page.locator('#comms')).toContainText('Need backup');

  await page.keyboard.down('KeyB'); await page.waitForTimeout(hold); await page.keyboard.press('Digit2'); await page.waitForTimeout(hold); await page.keyboard.up('KeyB');
  await expect.poll(async () => (await events(page, 'emote')).filter(e => e.id === 'p1').map(e => e.e)).toContain('dance');

  await page.keyboard.down('Tab');
  await expect(page.locator('#scoreboard')).toBeVisible();
  await page.keyboard.up('Tab');
});

test('jumping onto a crate-height obstacle (mantle)', async ({ page }) => {
  await boot(page);
  await startSolo(page);
  await land(page);
  // build a 1.5 m crate in front of the player on an open street (procedural maps: map.roads) and run + jump at it
  const top = await page.evaluate(() => {
    const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]);
    delete g.helis[p.id];
    const x = g.map.roads.cols[0], z = g.map.roads.cols[1] - 20, y = g.world.groundBelow(x, 200, z);
    Object.assign(p, { drop: null, x, y, z, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, onGround: true, hp: 1e6, maxHp: 1e6 });
    const b = { minX: x - 2, maxX: x + 2, minZ: z - 7, maxZ: z - 5, minY: y, maxY: y + 1.5, mat: 'crate' };
    g.world.boxes.push(b); g.world.solid.push(b);
    for (const c of g.world.grid) c.push(b);
    return y + 1.5;
  });
  // record the highest point every sim tick (slow CI frames can cross the crate top between polls)
  await page.evaluate(() => { const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]); window.__maxY = -1e9; const o = g.step.bind(g); g.step = dt => { o(dt); if (p.onGround) window.__maxY = Math.max(window.__maxY, p.y); }; });
  await page.keyboard.down('KeyW'); await page.waitForTimeout(250);
  await page.keyboard.down('Space'); await page.waitForTimeout(200); await page.keyboard.up('Space');
  await expect.poll(() => page.evaluate(() => window.__maxY), { timeout: 10_000 }).toBeGreaterThan(top - 0.05);
  await page.keyboard.up('KeyW');
});
