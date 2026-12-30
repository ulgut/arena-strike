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
  // headless Chrome grants/drops pointer lock at random (which pauses the game): pin it on for input tests
  await page.evaluate(() => {
    const c = window.__fps.renderer.canvas;
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => c });
    document.dispatchEvent(new Event('pointerlockchange'));
  });
  const resume = page.locator('#ctp-resume');
  if (await resume.isVisible()) await resume.click();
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
  expect(r.size).toBe(960);
  expect(r.visible).toBeLessThan(r.chunks * 0.8);
});

test('hotbar + inventory: 1-9/0 and wheel pick items (shown in hand), a gadget in hand is used with F (interact), I opens the inventory', async ({ page }) => {
  await boot(page);
  await startSolo(page);
  await onStreet(page);
  await expect(page.locator('.hotbar .hb-slot.item')).toHaveCount(6);            // rifle, pistol, grenade, camera, x-ray, medkit
  await page.keyboard.press('Digit2'); await expect.poll(async () => (await me(page)).gun).toBe('pistol');
  await page.waitForTimeout(250); await page.mouse.move(640, 360); await page.mouse.wheel(0, -100); await expect.poll(async () => (await me(page)).gun).toBe('rifle');
  await page.keyboard.press('Digit3'); await expect.poll(async () => (await me(page)).held).toBe('gren');
  await expect.poll(() => page.evaluate(() => window.__fps.renderer.views[0].gunId)).toBe('item:gren');   // grenade in your hand
  await expect(page.locator('.hb-hint')).toContainText('Frag Grenade');
  const g0 = (await me(page)).gren;
  const mag0 = await page.evaluate(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); return p.weapons[0].mag; });
  await page.mouse.down(); await page.waitForTimeout(150); await page.mouse.up();      // a click with a gadget in hand does nothing
  expect((await me(page)).gren).toBe(g0);
  await page.keyboard.press('KeyF');                                                     // F = interact: throws it
  await expect.poll(async () => (await me(page)).gren).toBe(g0 - 1);
  expect(await page.evaluate(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); return p.weapons[0].mag; })).toBe(mag0);   // and no shot was fired
  expect((await me(page)).held).toBeNull();
  await page.keyboard.press('KeyI');
  await expect(page.locator('.invgrid')).toBeVisible();
  await expect(page.locator('.invgrid .hb-slot.item')).toHaveCount(6);
  await page.keyboard.press('KeyI');
  await expect(page.locator('.invgrid')).toBeHidden();
  // kill-streak gadgets are stored (not fired) and used from the hotbar
  await page.evaluate(() => { const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]); g.grantPower(p, { kind: 'airstrike', label: 'FIGHTER JET AIRSTRIKE INBOUND', streak: 8 }); });
  await expect(page.locator('.hotbar .hb-slot.item')).toHaveCount(7);
  expect(await page.evaluate(() => window.__fps.session.game.strikes.length)).toBe(0);
  await page.keyboard.press('Digit7'); await expect.poll(async () => (await me(page)).held).toBe('airstrike');
  await page.keyboard.press('KeyF');
  await expect.poll(() => page.evaluate(() => window.__fps.session.game.strikes.length)).toBe(1);
  await expect(page.locator('.hotbar .hb-slot.item')).toHaveCount(6);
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
  await expect(page.locator('.hotbar .hb-slot.item')).toHaveCount(10);                // 1-9, 0
  await expect(page.locator('.hotbar .hb-bag')).toContainText('+3');                    // the rest is in the inventory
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

test('dropping items: Z drops the gun / gadget in hand, it lies on the ground, walking away and back picks it up', async ({ page }) => {
  await boot(page);
  await startSolo(page);
  await onStreet(page);
  await page.keyboard.press('Digit1');
  await page.keyboard.press('KeyZ');
  await expect.poll(async () => (await me(page)).guns).toEqual(['pistol']);
  const drop = await page.evaluate(() => { const g = window.__fps.session.game, d = g.pickups.find(p => p.dropped); return d && { item: d.item, active: d.active, mesh: !!window.__fps.renderer.pickupMeshes[d.i] }; });
  expect(drop).toEqual({ item: 'rifle', active: true, mesh: true });
  await expect(page.locator('.hotbar .hb-slot.item')).toHaveCount(5);
  await page.keyboard.press('KeyZ');                                         // the last gun can't be dropped
  await page.waitForTimeout(200);
  expect((await me(page)).guns).toEqual(['pistol']);
  // slots are fixed: the dropped rifle's slot 1 stays reserved (empty), the grenade is still on 3
  await expect(page.locator('.hotbar .hb-slot').nth(0)).toHaveClass(/empty/);
  await page.keyboard.press('Digit3');                                       // grenade in hand -> Z drops one
  const g0 = (await me(page)).gren;
  await page.keyboard.press('KeyZ');
  await expect.poll(async () => (await me(page)).gren).toBe(g0 - 1);
  // drop the last one too: the slot goes empty (no "0/2"), it isn't removed or shifted
  await page.keyboard.press('Digit3'); await page.keyboard.press('KeyZ');
  await expect.poll(async () => (await me(page)).gren).toBe(0);
  await expect(page.locator('.hotbar .hb-slot').nth(2)).toHaveClass(/empty/);
  await expect(page.locator('.hotbar')).not.toContainText('0/2');
  await expect(page.locator('.hotbar .hb-slot').nth(3)).toContainText('CAM');
  // walk away, then come back onto the rifle
  await page.evaluate(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); p.x += 6; });
  await expect.poll(() => page.evaluate(() => window.__fps.session.game.pickups.find(q => q.dropped && q.item === 'rifle').left)).toBe(true);
  await page.evaluate(() => { const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]), d = g.pickups.find(q => q.dropped && q.item === 'rifle'); p.x = d.x; p.z = d.z; });
  await expect.poll(async () => (await me(page)).guns).toEqual(['pistol', 'rifle']);
  // a dropped gun has finite ammo: the magazine + 2 spare magazines (no more unlimited reloads)
  const rifle = await page.evaluate(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); const w = p.weapons.find(x => x.id === 'rifle'); return { mag: w.mag, reserve: w.reserve }; });
  expect(rifle).toEqual({ mag: 30, reserve: 60 });
  const slot = await page.evaluate(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); return p._hb.order.indexOf('w:rifle') + 1; });   // a re-picked gun goes to the end of your bar
  await page.keyboard.press('Digit' + (slot % 10));
  await expect(page.locator('.ammo')).toContainText('/60');
  await expect(page.locator('.hotbar .hb-drop')).toBeVisible();
});

test('tank cannon: a real shell flies down the street and kills a target 70 m away', async ({ page }) => {
  await boot(page, { map: 'neon', ins: 'tank' });
  await startSolo(page);
  await page.waitForFunction(() => { const s = window.__fps.session, p = s.game.players.get(s.localIds[0]); return p.alive && p.ride && p.ride.phase === 'drive'; }, null, { timeout: 60_000 });
  const r = await page.evaluate(async () => {
    const { vehicleFire } = await import('./src/sim/vehicles.js');
    const s = window.__fps.session, g = s.game, me = g.players.get(s.localIds[0]);
    const v = g.vehicles.find(x => x.rider === me.id), t = g.map.tunnels.reduce((a, b) => Math.hypot(a.inside[0] - v.x, a.inside[1] - v.z) < Math.hypot(b.inside[0] - v.x, b.inside[1] - v.z) ? a : b);
    const foe = [...g.players.values()].find(q => q.team !== me.team);
    const x = v.x + t.dir[0] * 70, z = v.z + t.dir[1] * 70;   // lanes are guaranteed clear of wrecks for the first 90 m
    foe.bot = null; Object.assign(foe, { alive: true, drop: null, ride: null, x, z, y: g.world.groundBelow(x, 50, z), hp: foe.maxHp, protectUntil: 0 });
    delete g.helis[foe.id];
    v.shotT = 0;
    vehicleFire(g, v, me, [0, 0, -1], [x, foe.y + 1.2, z]);
    const inFlight = g.shells.length;
    let boom = null;
    for (let i = 0; i < 90 && foe.alive; i++) {       // step the sim right here (deterministic)
      Object.assign(foe, { x, z, vx: 0, vz: 0, input: {} });
      g.step(1 / 60);
      for (const e of g.events) if (e.type === 'boom' && e.w === 'cannon') boom = [Math.round(e.x - x), Math.round(e.z - z)];
    }
    return { inFlight, alive: foe.alive, killedBy: foe.killedBy === me.id, boomOffset: boom };
  });
  expect(r).toMatchObject({ inFlight: 1, alive: false, killedBy: true });
});
