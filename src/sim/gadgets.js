// Gadgets (grenades, security cameras) + kill-streak tech (recon UAV, attack drones, jet airstrikes, nukes).
// Pure simulation: runs on the host / locally; clients get entities + events over the network.
import { EYE_H, CROUCH_EYE, MEDKIT_MAX, MEDKIT_HEAL, MEDKIT_TIME } from './constants.js';
import { WEAPONS } from './weapons.js';
import { heliPos } from './drop.js';

export const GREN_MAX = 2, GREN_REGEN = 14, GREN_FUSE = 2.0, GREN_SPEED = 17;
export const CAM_COOLDOWN = 18, CAM_RANGE = 45, CAM_HALF_FOV = 1.1;
export const XRAY_TIME = 6, XRAY_COOLDOWN = 25, XRAY_RANGE = 70;
// kill-streak gadgets are stored in your inventory (hotbar) and used when you choose; bots use them at once
export const STREAK_ITEMS = ['uav', 'drone', 'airstrike', 'nuke'];
export const KILL_NAMES = { ram: '🚙 ROADKILL', grenade: 'Grenade', drone: 'Attack Drone', airstrike: 'Airstrike', nuke: '☢ NUKE' };
const G = 24;

export function initGadgets(g) {
  g.grenades = []; g.cameras = []; g.drones = []; g.strikes = []; g.booms = [];
  g.nuke = null; g.uav = new Array(g.teamCount).fill(0);
  g.revealed = Array.from({ length: g.teamCount }, () => new Set());
  g.entSeq = 1; g.revealT = 0;
}

export function resetPlayerGadgets(p) { p.medkits = Math.max(1, Math.min(MEDKIT_MAX, p.medkits || 0)); p.healUntil = 0; p.gren = GREN_MAX; p.grenRegen = 0; p.camCd = 0; p.grenCd = 0; p.xrayUntil = 0; p.xrayCd = p.xrayCd || 0; }

const eyeOf = p => [p.x, p.y + (p.crouch ? CROUCH_EYE : EYE_H), p.z];

// ------------------------------------------------------------------ gadget use
export function useGadget(g, p, kind, dir, origin) {
  if (!p.alive || g.over) return false;
  const now = g.time;
  if (STREAK_ITEMS.includes(kind)) {
    if (!p.inv || !(p.inv[kind] > 0) || (kind === 'nuke' && g.nuke)) return false;
    p.inv[kind]--;
    streakReward(g, p, kind);
    g.events.push({ type: 'used', id: p.id, kind });
    return true;
  }
  const o = origin || eyeOf(p);
  if (kind === 'gren') {
    if (p.gren <= 0 || now < (p.grenCd || 0)) return false;
    p.gren--; p.grenCd = now + 0.8;
    if (!p.grenRegen) p.grenRegen = now + GREN_REGEN;
    const up = 0.18;
    let vx = dir[0] * GREN_SPEED + (p.vx || 0) * 0.5, vy = (dir[1] + up) * GREN_SPEED, vz = dir[2] * GREN_SPEED + (p.vz || 0) * 0.5;
    // spawn just in front of the hand, but never inside geometry: if a wall is right there, start at the wall
    // face and bounce the throw back off it (like tossing a grenade against a wall you're standing at)
    const hit = g.world.raycast(o[0], o[1] - 0.1, o[2], dir[0], dir[1], dir[2], 0.9);
    const lead = hit.hit ? Math.max(0, hit.t - 0.3) : 0.6;
    if (hit.hit) {
      const dot = vx * hit.nx + vy * hit.ny + vz * hit.nz;
      vx = (vx - 2 * dot * hit.nx) * 0.35; vy = (vy - 2 * dot * hit.ny) * 0.35; vz = (vz - 2 * dot * hit.nz) * 0.35;
    }
    g.grenades.push({ id: 'g' + g.entSeq++, owner: p.id, team: p.team,
      x: o[0] + dir[0] * lead, y: o[1] + dir[1] * lead - 0.1, z: o[2] + dir[2] * lead,
      vx, vy, vz, fuse: now + GREN_FUSE });
    g.events.push({ type: 'throw', id: p.id });
    return true;
  }
  if (kind === 'med') {
    // full health as the HUD shows it (regen leaves fractions: 99.7 is displayed as 100) -> nothing to heal
    if ((p.medkits || 0) <= 0 || Math.ceil(p.hp) >= p.maxHp || now < (p.healUntil || 0)) return false;
    p.medkits--; p.healUntil = now + MEDKIT_TIME; p.healRate = MEDKIT_HEAL / MEDKIT_TIME;
    g.events.push({ type: 'medkit', id: p.id });
    return true;
  }
  if (kind === 'xray') {
    if (now < (p.xrayCd || 0)) return false;
    p.xrayUntil = now + XRAY_TIME; p.xrayCd = now + XRAY_COOLDOWN;
    g.events.push({ type: 'xray', id: p.id });
    return true;
  }
  if (kind === 'cam') {
    if (now < (p.camCd || 0)) return false;
    p.camCd = now + CAM_COOLDOWN;
    const hit = g.world.raycast(o[0], o[1], o[2], dir[0], dir[1], dir[2], 7);
    let x, y, z, yaw;
    if (hit.hit) {
      x = o[0] + dir[0] * hit.t + hit.nx * 0.18; y = o[1] + dir[1] * hit.t + hit.ny * 0.18; z = o[2] + dir[2] * hit.t + hit.nz * 0.18;
      yaw = hit.ny > 0.5 ? p.yaw : Math.atan2(-hit.nx, -hit.nz);
      if (hit.ny > 0.5) y += 0.25;
    } else {
      x = o[0] + dir[0] * 3; z = o[2] + dir[2] * 3; y = g.world.groundBelow(x, o[1], z, 0.1) + 0.4; yaw = p.yaw;
    }
    g.cameras = g.cameras.filter(c => c.owner !== p.id);
    g.cameras.push({ id: 'c' + g.entSeq++, owner: p.id, team: p.team, x, y, z, yaw, hp: 40 });
    g.events.push({ type: 'camera', id: p.id });
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ streak rewards
export function streakReward(g, p, kind) {
  const now = g.time;
  if (kind === 'uav') g.uav[p.team] = Math.max(g.uav[p.team], now) + 25;
  else if (kind === 'drone') {
    g.drones.push({ id: 'd' + g.entSeq++, owner: p.id, team: p.team, x: p.x, y: p.y + 4, z: p.z, yaw: p.yaw, hp: 80, until: now + 25, next: now + 1, ang: Math.random() * 6 });
  } else if (kind === 'airstrike') callAirstrike(g, p);
  else if (kind === 'nuke' && !g.nuke) {
    g.nuke = { owner: p.id, team: p.team, at: now + 10 };
    g.events.push({ type: 'nuke', team: p.team, at: g.nuke.at, id: p.id });
  }
}

function callAirstrike(g, p, aimPoint) {
  const half = g.world.half;
  // target: the densest cluster of enemies (a jet run should actually hit something); if you're aiming at a spot
  // with enemies near it, that wins. Fallback: where you aim, else the nearest enemy.
  const enemies = [...g.players.values()].filter(q => q.alive && q.team !== p.team && !q.ride && !q.drop);
  let tx = null, tz = null;
  const o = eyeOf(p);
  const d = [-Math.sin(p.yaw) * Math.cos(p.pitch), Math.sin(p.pitch), -Math.cos(p.yaw) * Math.cos(p.pitch)];
  const hit = g.world.raycast(o[0], o[1], o[2], d[0], d[1], d[2], 300);
  const aim = aimPoint || (hit.hit && hit.t > 10 ? [o[0] + d[0] * hit.t, o[2] + d[2] * hit.t] : null);
  const near = (x, z) => enemies.filter(q => Math.hypot(q.x - x, q.z - z) < 18).length;
  if (aim && near(aim[0], aim[1]) > 0) { tx = aim[0]; tz = aim[1]; }
  else if (enemies.length) {
    let best = null, bn = -1;
    for (const q of enemies) { const n = near(q.x, q.z); if (n > bn) { bn = n; best = q; } }
    const cl = enemies.filter(q => Math.hypot(q.x - best.x, q.z - best.z) < 18);
    tx = cl.reduce((a, q) => a + q.x, 0) / cl.length; tz = cl.reduce((a, q) => a + q.z, 0) / cl.length;
  } else if (aim) { tx = aim[0]; tz = aim[1]; }
  if (tx === null) { tx = 0; tz = 0; }
  // fly in from behind the caller toward the target
  let dx = tx - p.x, dz = tz - p.z; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
  const L = half + 80, speed = 60;
  const sx = tx - dx * L, sz = tz - dz * L;
  const t0 = g.time + 2.5;
  const tPass = t0 + L / speed;
  const bombs = [];
  for (let i = 0; i < 10; i++) {
    const off = (i - 4.5) * 4.5, lat = (Math.random() - 0.5) * 4;
    const bx = Math.max(-half + 2, Math.min(half - 2, tx + dx * off - dz * lat));
    const bz = Math.max(-half + 2, Math.min(half - 2, tz + dz * off + dx * lat));
    bombs.push({ t: tPass + off / speed + 0.6, x: bx, z: bz, done: false });
  }
  g.strikes.push({ id: 'j' + g.entSeq++, owner: p.id, team: p.team, sx, sz, dx, dz, len: L * 2, speed, t0, alt: 26, bombs });
  g.events.push({ type: 'jet', id: p.id, team: p.team, x: +tx.toFixed(1), z: +tz.toFixed(1), at: +tPass.toFixed(2) });
}

// ------------------------------------------------------------------ explosions
export function explode(g, x, y, z, r, dmg, owner, wid) {
  g.events.push({ type: 'boom', x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), r, w: wid });
  const attacker = owner ? g.players.get(owner) : null;
  const team = attacker ? attacker.team : (g.strikeTeam ?? -1);
  for (const q of [...g.players.values()]) {
    if (!q.alive || q.team === team) continue;
    const cy = q.y + 1.0;
    const d = Math.hypot(q.x - x, cy - y, q.z - z);
    if (d > r) continue;
    const vis = g.world.los(x, y + 0.3, z, q.x, cy, q.z);
    const amt = dmg * Math.pow(1 - d / r, 0.7) * (vis ? 1 : 0.35);
    if (amt >= 4) g.damage(q, attacker, amt, wid, false);
  }
  for (const list of [g.cameras, g.drones]) for (const e of list) {
    if (e.team === team) continue;
    if (Math.hypot(e.x - x, e.y - y, e.z - z) < r) e.hp -= dmg;
  }
}

// ------------------------------------------------------------------ per-tick update
export function stepGadgets(g, dt) {
  const now = g.time, w = g.world;
  // grenade regen + medkit healing over time
  for (const p of g.players.values()) {
    if (p.alive && p.healUntil > now) p.hp = Math.min(p.maxHp, p.hp + p.healRate * dt);
    if (p.grenRegen && now >= p.grenRegen) { p.gren = Math.min(p.grenMax || GREN_MAX, (p.gren || 0) + 1); p.grenRegen = p.gren < (p.grenMax || GREN_MAX) ? now + (p.psg ? 1 : GREN_REGEN) : 0; }
  }
  // grenades: ballistic + bounces
  for (const gr of g.grenades) {
    gr.vy -= G * dt;
    const R = 0.12;
    const nx = gr.x + gr.vx * dt;
    if (w.collide(nx, gr.y - R, gr.z, R, R * 2)) { gr.vx *= -0.45; } else gr.x = nx;
    const nz = gr.z + gr.vz * dt;
    if (w.collide(gr.x, gr.y - R, nz, R, R * 2)) { gr.vz *= -0.45; } else gr.z = nz;
    const ny = gr.y + gr.vy * dt;
    if (ny - R < w.floorY || w.collide(gr.x, ny - R, gr.z, R, R * 2)) {
      if (gr.vy < 0) { gr.vx *= 0.65; gr.vz *= 0.65; }
      gr.vy *= -0.35;
      if (Math.abs(gr.vy) < 1) gr.vy = 0;
    } else gr.y = ny;
    if (now >= gr.fuse) { gr.dead = true; explode(g, gr.x, gr.y, gr.z, 6.5, 125, gr.owner, 'grenade'); }
  }
  g.grenades = g.grenades.filter(x => !x.dead);

  // attack drones: orbit the owner, shoot visible enemies
  for (const d of g.drones) {
    const owner = g.players.get(d.owner);
    d.ang += dt * 0.9;
    const ax = owner && owner.alive ? owner.x + Math.cos(d.ang) * 3 : d.x;
    const az = owner && owner.alive ? owner.z + Math.sin(d.ang) * 3 : d.z;
    const ay = Math.max(owner && owner.alive ? owner.y + 4.2 : d.y, w.groundBelow(ax, d.y + 1, az, 0.3) + 3);
    const k = Math.min(1, dt * 3);
    d.x += (ax - d.x) * k; d.y += (ay - d.y) * k; d.z += (az - d.z) * k;
    if (now >= d.next && owner) {
      d.next = now + 0.3;
      let best = null, bd = 38;
      for (const q of g.players.values()) {
        if (!q.alive || q.team === d.team) continue;
        const dd = Math.hypot(q.x - d.x, q.y + 1 - d.y, q.z - d.z);
        if (dd < bd && w.los(d.x, d.y - 0.3, d.z, q.x, q.y + 1.1, q.z)) { bd = dd; best = q; }
      }
      if (best) {
        const tx = best.x - d.x, ty = best.y + 1.1 - (d.y - 0.3), tz = best.z - d.z, l = Math.hypot(tx, ty, tz);
        d.yaw = Math.atan2(-tx, -tz);
        const sp = WEAPONS.drone.spread;
        const dir = [tx / l + (Math.random() - 0.5) * sp * 2, ty / l + (Math.random() - 0.5) * sp * 2, tz / l + (Math.random() - 0.5) * sp * 2];
        const dl = Math.hypot(...dir);
        g.fireShot(owner, [d.x, d.y - 0.3, d.z], [dir.map(v => v / dl)], 'drone', 0, 'drone');
      }
    }
    if (now >= d.until || d.hp <= 0) { d.dead = true; g.events.push({ type: 'boom', x: d.x, y: d.y, z: d.z, r: 2, w: 'drone', small: 1 }); }
  }
  g.drones = g.drones.filter(x => !x.dead);

  // cameras destroyed?
  for (const c of g.cameras) if (c.hp <= 0) { c.dead = true; g.events.push({ type: 'boom', x: c.x, y: c.y, z: c.z, r: 1.5, w: 'camera', small: 1 }); }
  g.cameras = g.cameras.filter(x => !x.dead);

  // airstrikes
  for (const s of g.strikes) {
    for (const b of s.bombs) {
      if (!b.done && now >= b.t) {
        b.done = true;
        const y = w.groundBelow(b.x, 60, b.z, 0.2);
        g.strikeTeam = s.team;
        explode(g, b.x, y + 0.3, b.z, 8.5, 175, g.players.has(s.owner) ? s.owner : null, 'airstrike');
        g.strikeTeam = undefined;
      }
    }
    if (now > s.t0 + s.len / s.speed + 1 && s.bombs.every(b => b.done)) s.dead = true;
  }
  g.strikes = g.strikes.filter(x => !x.dead);

  // nuke
  if (g.nuke && !g.nuke.done && now >= g.nuke.at && !g.over) {
    g.nuke.done = true;
    const owner = g.players.get(g.nuke.owner);
    g.events.push({ type: 'nukeboom', team: g.nuke.team });
    g.nuking = true;
    for (const q of [...g.players.values()]) if (q.alive && q.team !== g.nuke.team) g.kill(q, owner, 'nuke', false);
    g.nuking = false;
    if (!g.over) {
      g.over = true; g.winner = g.nuke.team;
      g.events.push({ type: 'over', winner: g.nuke.team, scores: g.teamScores.slice(), nuke: true });
    }
  }

  // intel: who each team can see (UAV + security cameras), recomputed 4x per second
  g.revealT -= dt;
  if (g.revealT <= 0) {
    g.revealT = 0.25;
    for (let t = 0; t < g.teamCount; t++) g.revealed[t].clear();
    for (const q of g.players.values()) {
      if (!q.alive) continue;
      for (let t = 0; t < g.teamCount; t++) if (t !== q.team && g.uav[t] > now) g.revealed[t].add(q.id);
    }
    for (const c of g.cameras) {
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      for (const q of g.players.values()) {
        if (!q.alive || q.team === c.team) continue;
        const dx = q.x - c.x, dz = q.z - c.z, dist = Math.hypot(dx, dz);
        if (dist > CAM_RANGE) continue;
        if (dist > 1 && Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / dist))) > CAM_HALF_FOV) continue;
        if (w.los(c.x, c.y, c.z, q.x, q.y + 1.2, q.z)) g.revealed[c.team].add(q.id);
      }
    }
  }
}

// ------------------------------------------------------------------ entities for rendering / network
// [kind, id, x, y, z, yaw, team]   kind: g=grenade c=camera d=drone j=jet
export function entities(g) {
  const r = v => Math.round(v * 100) / 100;
  const out = [];
  const seenH = new Set();
  for (const [pid, h] of Object.entries(g.helis || {})) {
    const t = g.time;
    if (t > h.dropAt + 9) { delete g.helis[pid]; continue; }
    if (seenH.has(h.id)) continue;   // shared squad helicopter
    seenH.add(h.id);
    const s = heliPos(h, t);
    out.push(['h', h.id, r(s.x), r(s.y), r(s.z), r(h.yaw), h.team, s.ramp]);
  }
  for (const e of g.grenades) out.push(['g', e.id, r(e.x), r(e.y), r(e.z), 0, e.team]);
  for (const e of g.cameras) out.push(['c', e.id, r(e.x), r(e.y), r(e.z), r(e.yaw), e.team]);
  for (const e of g.drones) out.push(['d', e.id, r(e.x), r(e.y), r(e.z), r(e.yaw), e.team]);
  for (const s of g.strikes) {
    const t = g.time - s.t0, dist = t * s.speed;
    if (t < 0 || dist > s.len) continue;
    out.push(['j', s.id, r(s.sx + s.dx * dist), s.alt, r(s.sz + s.dz * dist), r(Math.atan2(-s.dx, -s.dz)), s.team]);
  }
  return out;
}

// Deployables that bullets can hit: returns [{e, minX..}] boxes
export function shootables(g) {
  const out = [];
  for (const c of g.cameras) out.push({ e: c, team: c.team, r: 0.25, h0: -0.2, h1: 0.25 });
  for (const d of g.drones) out.push({ e: d, team: d.team, r: 0.55, h0: -0.25, h1: 0.2 });
  return out;
}

// Bot grenade aim: ballistic pitch to land near (tx,ty,tz). Returns a direction or null.
export function throwDir(from, tx, ty, tz) {
  const dx = tx - from[0], dz = tz - from[2], dy = ty - from[1];
  const d = Math.hypot(dx, dz);
  const v = GREN_SPEED;
  const disc = v ** 4 - G * (G * d * d + 2 * dy * v * v);
  if (disc < 0) return null;
  const th = Math.atan((v * v - Math.sqrt(disc)) / (G * d)) - 0.18; // compensate the built-in upward toss
  return [Math.cos(th) * dx / d, Math.sin(th), Math.cos(th) * dz / d];
}
