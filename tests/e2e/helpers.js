// Shared helpers for the end-to-end suite. The game exposes window.__fps (session/renderer/bench) for tests.
import { expect } from '@playwright/test';

// CI has no GPU: force the WebGL2 path (SwiftShader). Locally exercise WebGPU (Metal).
export const GPU = process.env.GPU || (process.env.CI ? 'webgl' : 'webgpu');
export const RENDER_Q = process.env.CI ? '&renderEvery=10' : '';

export async function boot(page, { noderive = false, map = 'foundry', teams = 2, teamSize = 2, diff = 'easy', target = 25, ins = 'heli', name = 'Tester', quality = 'low', aim = 'hold' } = {}) {
  await page.addInitScript((o) => {
    if (sessionStorage.getItem('booted')) return;   // only seed settings on the first load
    sessionStorage.setItem('booted', '1');
    localStorage.setItem('fpsg1.cfg', JSON.stringify({ mode: 'solo', mapId: o.map, teams: o.teams, teamSize: o.teamSize, diff: o.diff, target: o.target, soloteam: 0 }));
    localStorage.setItem('fpsg1.ins', o.ins);
    localStorage.setItem('fpsg1.name1', o.name);
    if (o.quality) localStorage.setItem('fpsg1.quality', o.quality); else localStorage.removeItem('fpsg1.quality');
    localStorage.setItem('fpsg1.aim', o.aim);
    if (o.noderive) localStorage.setItem('fpsg1.noderive', '1');
  }, { map, teams, teamSize, diff, target, ins, name, quality, aim, noderive });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/?gpu=${GPU}${RENDER_Q}`);
  await expect(page.locator('#gpu-info')).toContainText('Graphics backend');
  return errors;
}

export async function startSolo(page) {
  await page.locator('[data-go="setup"][data-mode="solo"]').click();
  await page.locator('#btn-start').click();
  await page.locator('#ctp-resume').click();
  await page.waitForFunction(() => window.__fps.session && !window.__fps.session.paused);
}

// Snapshot of the local player's state.
export const me = page => page.evaluate(() => {
  const s = window.__fps.session, g = s.game || s;
  const p = s.game ? g.players.get(s.localIds[0]) : s.me;
  const w = p.weapons ? p.weapons[p.cur] : null;
  const v = p.ride && s.game ? g.vehicles.find(x => x.id === p.ride.id) : (p.vehicle || null);
  return { x: p.x, y: p.y, z: p.z, yaw: p.yaw, alive: p.alive, drop: p.drop || null, ride: p.ride ? { kind: p.ride.kind, phase: p.ride.phase } : null,
    zoom: !!p.zoom, crouch: !!p.crouch, hp: p.hp, gren: p.gren, mag: w && w.mag, weapon: w && w.id, reloading: !!(w && w.reloadUntil), dual: !!p.dual,
    vx: v ? v.x : null, vz: v ? v.z : null };
});

export async function until(page, fn, { timeout = 60_000, step = 200 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const s = await me(page);
    if (fn(s)) return s;
    if (Date.now() - t0 > timeout) throw new Error('until() timed out; last state ' + JSON.stringify(s));
    await page.waitForTimeout(step);
  }
}

// Put the local player on the ground right away (for tests that aren't about the insertion).
export async function land(page, at) {
  await page.waitForFunction(() => { const s = window.__fps.session; const p = s.game.players.get(s.localIds[0]); return p && p.alive; });
  await page.evaluate((at) => {
    const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]);
    const x = at ? at[0] : p.x, z = at ? at[1] : p.z;
    delete g.helis[p.id];
    Object.assign(p, { drop: null, ride: null, x, z, y: g.world.groundBelow(x, 200, z), vx: 0, vy: 0, vz: 0, onGround: true, alive: true, hp: 1e6, maxHp: 1e6 });
  }, at);
}

// Collect game events of interest from the running session (wraps handleEvents' source: drainEvents).
export async function recordEvents(page) {
  await page.evaluate(() => {
    const g = window.__fps.session.game;
    window.__ev = [];
    const orig = g.drainEvents.bind(g);
    g.drainEvents = () => { const e = orig(); for (const x of e) window.__ev.push(x); return e; };
  });
}
export const events = (page, type) => page.evaluate(t => window.__ev.filter(e => !t || e.type === t), type);
