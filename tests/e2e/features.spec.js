import { test, expect } from '@playwright/test';
import { boot, startSolo } from './helpers.js';

// put the local player on foot on an open street (procedural maps: street columns are in map.roads)
async function onStreet(page) {
  await page.waitForFunction(() => { const s = window.__fps.session; return s.game.players.get(s.localIds[0]).alive; });
  await page.evaluate(() => {
    const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]);
    delete g.helis[p.id];
    const x = g.map.roads.cols[1], z = g.map.roads.cols[0] + 10;
    Object.assign(p, { drop: null, ride: null, x, z, y: g.world.groundBelow(x, 200, z), protectUntil: g.time + 60 });
  });
  await page.waitForTimeout(400);
}
const me = page => page.evaluate(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); return { gun: p.weapons[p.cur].id, guns: p.weapons.map(w => w.id), held: p._hb && p._hb.held, gren: p.gren, hp: p.hp, maxHp: p.maxHp, inv: { ...p.inv }, power: { ...p.power }, t: s.game.time }; });

test('procedural maps: same seed = same map, big map streams (far chunks hidden), minimap shows the local area', async ({ page }) => {
  await boot(page, { map: 'canyon' });
  const det = await page.evaluate(async () => {
    const { generateMap } = await import('./src/sim/procgen.js');
    const a = generateMap('canyon', 42, 480), b = generateMap('canyon', 42, 480), c = generateMap('canyon', 43, 480);
    return { same: JSON.stringify(a.boxes) === JSON.stringify(b.boxes), differs: JSON.stringify(a.boxes) !== JSON.stringify(c.boxes), tunnels: a.tunnels.length, water: a.water.length };
  });
  expect(det).toEqual({ same: true, differs: true, tunnels: 4, water: 1 });
  await page.locator('[data-go="setup"][data-mode="solo"]').click();
  await page.locator('#seg-mapsize').getByRole('button', { name: /Huge/ }).click();
  await page.locator('#btn-start').click();
  await page.locator('#ctp-resume').click();
  await onStreet(page);
  const r = await page.evaluate(() => { const s = window.__fps.session, R = window.__fps.renderer; R.render(); return { size: s.game.map.size, chunks: R.chunks.length, visible: R.chunks.filter(c => c.obj.visible).length }; });
  expect(r.size).toBe(640);
  expect(r.visible).toBeLessThan(r.chunks * 0.8);
});

test('hotbar + inventory: 1-9 and wheel pick guns, a gadget in hand is used by clicking, I opens the inventory', async ({ page }) => {
  await boot(page);
  await startSolo(page);
  await onStreet(page);
  await expect(page.locator('.hotbar .hb-slot')).toHaveCount(6);            // rifle, pistol, grenade, camera, x-ray, medkit
  await page.keyboard.press('Digit2'); await expect.poll(async () => (await me(page)).gun).toBe('pistol');
  await page.mouse.move(640, 360); await page.mouse.wheel(0, -100); await expect.poll(async () => (await me(page)).gun).toBe('rifle');
  await page.keyboard.press('Digit3'); await expect.poll(async () => (await me(page)).held).toBe('gren');
  await expect(page.locator('.hb-hint')).toContainText('Frag Grenade');
  const g0 = (await me(page)).gren;
  await page.mouse.down(); await page.mouse.up();
  await expect.poll(async () => (await me(page)).gren).toBe(g0 - 1);
  expect((await me(page)).held).toBeNull();
  await page.keyboard.press('KeyI');
  await expect(page.locator('.invgrid')).toBeVisible();
  await expect(page.locator('.invgrid .hb-slot')).toHaveCount(6);
  await page.keyboard.press('KeyI');
  await expect(page.locator('.invgrid')).toBeHidden();
  // kill-streak gadgets are stored (not fired) and used from the hotbar
  await page.evaluate(() => { const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]); g.grantPower(p, { kind: 'airstrike', label: 'FIGHTER JET AIRSTRIKE INBOUND', streak: 8 }); });
  await expect(page.locator('.hotbar .hb-slot')).toHaveCount(7);
  expect(await page.evaluate(() => window.__fps.session.game.strikes.length)).toBe(0);
  await page.keyboard.press('Digit7'); await expect.poll(async () => (await me(page)).held).toBe('airstrike');
  await page.mouse.down(); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__fps.session.game.strikes.length)).toBe(1);
  await expect(page.locator('.hotbar .hb-slot')).toHaveCount(6);
});

test('PSG cheat name: every gun, 500 HP, permanent power-ups, 9 grenades, every streak gadget', async ({ page }) => {
  await boot(page, { name: 'PSG' });
  await startSolo(page);
  await onStreet(page);
  const p = await me(page);
  expect(p.guns).toEqual(['rifle', 'smg', 'shotgun', 'sniper', 'pistol']);
  expect(p.maxHp).toBe(500);
  expect(p.gren).toBe(9);
  expect(p.inv).toEqual({ uav: 1, drone: 1, airstrike: 1, nuke: 1 });
  for (const k of ['speed', 'damage', 'rapid']) expect(p.power[k]).toBeGreaterThan(p.t + 1e5);
  await expect(page.locator('.powers')).toContainText('PSG MODE');
  await expect(page.locator('.hotbar .hb-slot')).toHaveCount(13);
});

test('free-for-all with a time limit: own colours, ranked scoreboard, clock, ends on time', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('fpsg1.cfg')); localStorage.setItem('fpsg1.cfg', JSON.stringify({ ...c, ffa: true, ffaSize: 6, time: 5 })); });
  await page.reload();
  await startSolo(page);
  const g = await page.evaluate(() => { const g = window.__fps.session.game; return { ffa: g.ffa, teams: g.teamCount, players: g.players.size, colours: new Set([...g.players.values()].map(p => p.team)).size, limit: g.timeLimit }; });
  expect(g).toEqual({ ffa: true, teams: 6, players: 6, colours: 6, limit: 300 });
  await expect(page.locator('#scorebar .clock')).toHaveText(/^[45]:\d\d$/);
  await page.keyboard.down('Tab');
  await expect(page.locator('#scoreboard')).toContainText('Free-for-all');
  await page.keyboard.up('Tab');
  await page.evaluate(() => { const g = window.__fps.session.game; g.time = g.timeLimit - 0.05; });
  await expect.poll(() => page.evaluate(() => window.__fps.session.game.over), { timeout: 10_000 }).toBe(true);
});

test('Fortnite-style sniper scope with a live range finder', async ({ page }) => {
  await boot(page, { map: 'canyon' });
  await startSolo(page);
  await onStreet(page);
  await page.evaluate(async () => { const { makeWeaponState } = await import('./src/sim/weapons.js'); const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); p.weapons[0] = makeWeaponState('sniper'); p.cur = 0; });
  await page.mouse.down({ button: 'right' });
  await page.evaluate(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); p.yaw = 0; p.pitch = -0.08; });
  await expect(page.locator('.scope')).toBeVisible();
  await expect(page.locator('.sc-zoom')).toHaveText('4×');
  await expect(page.locator('.sc-range')).toHaveText(/^\d+m$/);
  await page.mouse.up({ button: 'right' });
});

test('audio keeps playing through a long firefight (no cut-out)', async ({ page }) => {
  await boot(page);
  const rows = await page.evaluate(async () => {
    const a = await import('./src/client/audio.js'); a.initAudio();
    const out = []; let k = 0;
    const iv = setInterval(() => { a.sfx('shot', { dist: 4 + (k % 5) * 20, w: ['rifle', 'smg', 'shotgun'][k % 3] }); if (k % 30 === 0) a.sfx('boom', { dist: 30 }); k++; }, 60);
    for (let i = 0; i < 8; i++) {
      await new Promise(r => setTimeout(r, 4000));
      let peak = 0; for (let j = 0; j < 10; j++) { await new Promise(r => setTimeout(r, 40)); peak = Math.max(peak, a._audioProbe().rms); }
      out.push({ state: a._audioProbe().state, voices: a._audioProbe().voices, peak });
    }
    clearInterval(iv); return out;
  });
  for (const r of rows) { expect(r.voices).toBeLessThanOrEqual(48); expect(r.peak).toBeGreaterThan(0.01); expect(r.peak).toBeLessThan(0.9); }
  expect(rows.at(-1).state === 'running' || rows.at(-1).state === 'suspended').toBe(true);
});
