// Insertion vehicles (jeep / tank / boat):
//   'auto'   – cinematic: the vehicle drives in from outside the arena through your team's tunnel (boats: a
//              canal) and stops facing a clear lane to the middle. Riders can't be hit until they jump out.
//   'drive'  – YOU drive it for DRIVE_TIME seconds: W/S throttle, A/D steer, mouse aims the turret, click fires
//              the vehicle weapon (tank cannon / mounted MG), F bails out early. Bots skip this phase.
//   'parked' – you hop out; the vehicle sits for a few seconds and is removed.
import { EYE_H } from './constants.js';
import { WEAPONS } from './weapons.js';

export const DRIVE_TIME = 10;

export const INSERTIONS = [
  { id: 'heli', label: 'Helicopter', icon: '🚁', desc: 'Skydive in, pull your chute' },
  { id: 'jeep', label: 'Jeep', icon: '🚙', desc: 'Fast · mounted MG · drive it' },
  { id: 'tank', label: 'Tank', icon: '🛡️', desc: 'Armoured · cannon · drive it' },
  { id: 'boat', label: 'Boat', icon: '🚤', desc: 'Waterways (Foundry, Neon)' },
];

export const SPEC = {
  jeep: { speed: 26, seat: 0.3, armor: 0.8, width: 1.4, radius: 1.5, gun: 'vmg', autoRate: 0.22, range: 55, maxV: 22, accel: 12, turn: 1.9, rev: 7, hp: 300 },
  tank: { speed: 13, seat: 1.4, armor: 0.4, width: 1.9, radius: 2.1, gun: 'cannon', autoRate: 5, range: 75, maxV: 10, accel: 5, turn: 1.1, rev: 4, hp: 900, pivot: true },
  boat: { speed: 20, seat: 0.75, armor: 0.8, width: 1.2, radius: 1.4, gun: 'vmg', autoRate: 0.25, range: 55, maxV: 18, accel: 9, turn: 1.6, rev: 5, hp: 260 },
};

WEAPONS.vmg = { id: 'vmg', name: 'Mounted MG', dmg: 8, head: 1.5, rate: 0.1, auto: true, mag: 999, reload: 0, spread: 0.03, pellets: 1, near: 25, far: 60, minF: 0.6, recoil: 0.004, range: 80, hidden: true };
WEAPONS.cannon = { id: 'cannon', name: 'Tank Cannon', dmg: 0, head: 1, rate: 1.6, auto: false, mag: 999, reload: 0, spread: 0.006, pellets: 1, near: 100, far: 200, minF: 1, recoil: 0.05, range: 450, hidden: true };
// Tank shells are real projectiles: fast, a gentle arc (aimed shots compensate, so they land on the crosshair),
// up to 450 m; a direct hit kills, the blast hurts everyone close by.
export const SHELL = { speed: 180, gravity: 6, range: 450, direct: 260, radius: 6, splash: 170 };

export function initVehicles(g) { g.vehicles = []; }

const ease = t => t * t * (3 - 2 * t);

function zoneCenter(g, zone) {
  const zs = g.map.spawns[zone];
  return { x: zs.reduce((a, s) => a + s.x, 0) / zs.length, z: zs.reduce((a, s) => a + s.z, 0) / zs.length };
}

// Routes: vehicles start OUTSIDE the arena, come in through their team's tunnel (or a canal for boats),
// and stop a little way inside, facing a straight clear lane to the middle (the player then drives it).
function densify(pts, yAt) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 1.5));
    for (let k = 0; k < n; k++) { const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n; out.push([x, yAt(x, z), z]); }
  }
  const l = pts[pts.length - 1]; out.push([l[0], yAt(l[0], l[1]), l[1]]);
  return out;
}

function groundRoute(g, zone, kind) {
  const t = g.map.tunnels && g.map.tunnels[zone];
  if (!t) return null;
  const half = g.world.half;
  const yAt = (x, z) => (Math.abs(x) >= half - 0.5 || Math.abs(z) >= half - 0.5) ? 0 : g.world.groundBelow(x, 3, z, 1);
  const path = densify([t.start, t.mouth, t.inside], yAt);
  const mouth = Math.max(0, path.findIndex(p => Math.abs(p[0]) < half && Math.abs(p[2]) < half));
  if (kind === 'jeep') {
    // stunt: weave left/right through incoming fire once out of the tunnel (fades out before you take the wheel)
    const [dx, dz] = t.dir, n = path.length - 1 - mouth;
    for (let i = mouth + 2; i < path.length - 2; i++) {
      const u = (i - mouth) / n, off = Math.sin(u * Math.PI * 4) * 2.2 * Math.sin(u * Math.PI);
      const x = path[i][0] - dz * off, z = path[i][2] + dx * off;
      if (!g.world.collide(x, path[i][1] + 0.3, z, 1.2, 1.4)) { path[i][0] = x; path[i][2] = z; }
    }
  }
  return { path, mouth, key: 'tunnel' + zone };
}

function boatRoute(g, zone) {
  const water = (g.map.water || []).filter(w => w.entry);
  if (!water.length) return null;
  const zs = g.map.spawns[zone];
  const cx = zs.reduce((a, s) => a + s.x, 0) / zs.length, cz = zs.reduce((a, s) => a + s.z, 0) / zs.length;
  let best = null, bd = 1e9;
  for (const wa of water) wa.routes.forEach((r, ri) => {
    const d = Math.hypot(r[0][0] - cx, r[0][1] - cz);
    if (d < bd) { bd = d; best = { r, y: wa.y, key: 'canal' + water.indexOf(wa) + '_' + ri }; }
  });
  const half = g.world.half;
  const path = densify(best.r, () => best.y - 0.15);
  const mouth = Math.max(0, path.findIndex(p => Math.abs(p[0]) < half && Math.abs(p[2]) < half));
  // stunt: hit the ramp just inside the canal mouth and jump (arc over ~14 m), splash down
  let d = 0;
  for (let i = mouth + 1; i < path.length; i++) {
    d += Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]);
    if (d > 10 && d < 24) path[i][1] += Math.sin(Math.PI * (d - 10) / 14) * 4.5;
  }
  return { path, mouth, key: best.key };
}

export function measure(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]));
  return cum;
}

export function samplePath(v, t) {
  const u = Math.max(0, Math.min(1, (t - v.t0) / v.dur));
  // accelerate out of the base, cruise, slow at the end
  const s = (u < 0.15 ? ease(u / 0.15) * 0.075 : u > 0.85 ? 0.925 + ease((u - 0.85) / 0.15) * 0.075 : 0.075 + (u - 0.15) / 0.7 * 0.85) * v.cum[v.cum.length - 1];
  let i = 1;
  while (i < v.cum.length - 1 && v.cum[i] < s) i++;
  const a = v.path[i - 1], b = v.path[i];
  const seg = v.cum[i] - v.cum[i - 1] || 1, k = Math.max(0, Math.min(1, (s - v.cum[i - 1]) / seg));
  return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, z: a[2] + (b[2] - a[2]) * k, yaw: Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])), u };
}

function distToWaterCenter(map, x, z) {
  const w = inWaterRect(map, x, z, 0) || (map.water || [])[0];
  if (!w) return 0;
  const cx = Math.max(w.minX + 3, Math.min(w.maxX - 3, x));
  return Math.hypot(x - cx, z - (w.minZ + w.maxZ) / 2);
}

export function inWaterRect(map, x, z, margin = 0) {
  for (const w of map.water || []) if (x > w.minX + margin && x < w.maxX - margin && z > w.minZ + margin && z < w.maxZ - margin) return w;
  return null;
}

/** Arcade driving for the 'drive' phase (shared by host and clients). v: {kind,x,y,z,yaw,speed}. */
export function driveStep(world, map, v, inp, dt, others = []) {
  const sp = SPEC[v.kind];
  const thr = inp.fwd || 0, steer = -(inp.strafe || 0);
  if (thr > 0) v.speed += sp.accel * dt * (v.speed < 0 ? 2 : 1);
  else if (thr < 0) v.speed -= sp.accel * dt * (v.speed > 0 ? 2 : 0.8);
  else v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), sp.accel * 0.6 * dt);
  v.speed = Math.max(-sp.rev, Math.min(sp.maxV, v.speed));
  const grip = sp.pivot ? 1 : Math.max(0.4, Math.min(1, Math.abs(v.speed) / 4));   // can still creep-turn when stopped
  v.yaw += steer * sp.turn * dt * grip * (v.speed < -0.1 ? -1 : 1);
  const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
  const nx = v.x + fx * v.speed * dt, nz = v.z + fz * v.speed * dt;
  const lim = world.half - sp.radius - 1;
  const tryMove = (x, z) => {
    if (Math.abs(x) > lim || Math.abs(z) > lim) return null;
    for (const o of others) if (Math.hypot(x - o.x, z - o.z) < sp.radius + o.r && Math.hypot(x - o.x, z - o.z) < Math.hypot(v.x - o.x, v.z - o.z)) return null;   // other vehicles
    if (v.kind === 'boat') {
      // stay in the water; if already at the edge, still allow moves that head back inside
      const m = sp.radius * 0.6;
      const ok = !!inWaterRect(map, x, z, m) || (!inWaterRect(map, v.x, v.z, m) && !!inWaterRect(map, x, z, 0) && distToWaterCenter(map, x, z) < distToWaterCenter(map, v.x, v.z));
      return ok ? v.y : null;
    }
    const y = world.groundBelow(x, v.y + 0.8, z, sp.radius * 0.6);
    const r = sp.width * 0.8, stuckNow = !!world.collide(v.x, v.y + 0.3, v.z, r, 1.3);
    if (y - v.y > 0.8 || (!stuckNow && world.collide(x, y + 0.3, z, r, 1.3))) return null;
    return y;
  };
  // full move, else slide along walls (x-only / z-only), else bump
  let y = tryMove(nx, nz);
  if (y !== null) { v.x = nx; v.z = nz; }
  else if ((y = tryMove(nx, v.z)) !== null) { v.x = nx; v.speed *= 0.97; }
  else if ((y = tryMove(v.x, nz)) !== null) { v.z = nz; v.speed *= 0.97; }
  else { v.speed *= -0.25; return; }
  v.y += (y - v.y) * Math.min(1, dt * 12);
}

/** Try to start a vehicle insertion for p from spawn zone. Returns true if p is now riding. */
export function startRide(g, p, kind, zone) {
  const spec = SPEC[kind];
  if (!spec) return false;
  const route = kind === 'boat' ? boatRoute(g, zone) : groundRoute(g, zone, kind);
  if (!route) return false;
  const { path, mouth, key } = route;
  const cum = measure(path);
  const len = cum[cum.length - 1];
  // one vehicle at a time per tunnel/canal: later arrivals wait outside (no collisions in the cinematic)
  g.laneFree = g.laneFree || {};
  const t0 = Math.max(g.time + 0.6, g.laneFree[key] || 0);
  g.laneFree[key] = t0 + 3.2;
  const v = { id: 'v' + g.entSeq++, kind, team: p.team, rider: p.id, path, cum, mouth, t0, dur: len / spec.speed * 1.25 + 0.6,
    spec, next: g.time + 1.5, turret: 0, phase: 'auto', speed: 0, hp: spec.hp, isBot: p.isBot, shotT: 0 };
  const s = samplePath(v, g.time);
  Object.assign(v, { x: s.x, y: s.y, z: s.z, yaw: s.yaw });
  g.vehicles.push(v);
  p.ride = { id: v.id, kind, phase: 'auto', armor: spec.armor, until: v.t0 + v.dur, t0: v.t0, dur: v.dur, path, cum, mouth, seat: spec.seat };
  Object.assign(p, { x: s.x, y: s.y + spec.seat, z: s.z, yaw: s.yaw, drop: null, onGround: true });
  g.events.push({ type: 'ride', id: p.id, kind, v: v.id });
  return true;
}

function dismount(g, v, rider) {
  const sx = Math.cos(v.yaw) * (v.spec.radius + 1), sz = -Math.sin(v.yaw) * (v.spec.radius + 1);
  for (const side of [1, -1]) {
    const nx = v.x + sx * side, nz = v.z + sz * side;
    const ny = g.world.groundBelow(nx, v.y + 2, nz);
    if (!g.world.collide(nx, ny + 0.05, nz) && (v.kind !== 'boat' || ny > v.y - 3)) { rider.x = nx; rider.z = nz; rider.y = ny; break; }
    rider.y = v.y + v.spec.seat;
  }
  rider.ride = null; rider.vy = 3; rider.vx = rider.vz = 0; rider.onGround = false;
  v.phase = 'parked'; v.parkUntil = g.time + (v.kind === 'boat' ? 1.5 : 4); v.speed = 0;   // an empty boat in a narrow canal is in your face: gone quickly
  g.events.push({ type: 'dismount', id: rider.id, kind: v.kind, x: +rider.x.toFixed(2), y: +rider.y.toFixed(2), z: +rider.z.toFixed(2) });
}

// Player-fired vehicle weapon (drive phase). dir = aim direction.
export function vehicleFire(g, v, rider, dir, aimPoint) {
  const now = g.time, w = WEAPONS[v.spec.gun];
  if (now < v.shotT) return;
  v.shotT = now + w.rate;
  rider.protectUntil = 0;
  const ox = v.x, oy = v.y + (v.kind === 'tank' ? 2.4 : 1.9), oz = v.z;
  if (aimPoint) {   // from the gun to the point under the crosshair
    const ax = aimPoint[0] - ox, ay = aimPoint[1] - oy, az = aimPoint[2] - oz, l = Math.hypot(ax, ay, az);
    if (l > 2) dir = [ax / l, ay / l, az / l];
  }
  if (v.kind === 'tank') {
    const S = SHELL, mx = ox + dir[0] * 3, my = oy + dir[1] * 3, mz = oz + dir[2] * 3;
    let vy = dir[1] * S.speed;
    if (aimPoint) {   // lob a touch higher so the arc comes down exactly on the aim point
      const T = Math.hypot(aimPoint[0] - mx, aimPoint[1] - my, aimPoint[2] - mz) / S.speed;
      vy += 0.5 * S.gravity * T;
    }
    (g.shells || (g.shells = [])).push({ id: 'S' + (g.entSeq = (g.entSeq || 1) + 1), owner: rider.id, team: v.team, x: mx, y: my, z: mz, vx: dir[0] * S.speed, vy, vz: dir[2] * S.speed, flown: 0 });
    g.events.push({ type: 'shot', s: rider.id, w: 'cannon', o: [ox, oy, oz], e: [[mx + dir[0] * 4, my + dir[1] * 4, mz + dir[2] * 4, 0]], src: 'vehicle' });
  } else {
    const sp = w.spread, d = [dir[0] + (Math.random() - 0.5) * sp, dir[1] + (Math.random() - 0.5) * sp, dir[2] + (Math.random() - 0.5) * sp];
    const l = Math.hypot(...d);
    g.fireShot(rider, [ox, oy, oz], [d.map(x => x / l)], 'vmg', 0, 'vehicle');
  }
}

function stepShells(g, dt) {
  if (!g.shells || !g.shells.length) return;
  const S = SHELL;
  for (const s of g.shells) {
    const nx = s.x + s.vx * dt, ny = s.y + s.vy * dt, nz = s.z + s.vz * dt;
    s.vy -= S.gravity * dt;
    const dx = nx - s.x, dy = ny - s.y, dz = nz - s.z, len = Math.hypot(dx, dy, dz) || 1e-6;
    const d = [dx / len, dy / len, dz / len];
    let end = len, victim = null;
    const hit = g.world.raycast(s.x, s.y, s.z, d[0], d[1], d[2], len);
    if (hit.hit) end = hit.t;
    for (const q of g.players.values()) {   // direct hit: the shell stops in the body
      if (!q.alive || q.team === s.team || q.ride) continue;
      const tx = q.x - s.x, ty = q.y + 1 - s.y, tz = q.z - s.z, along = tx * d[0] + ty * d[1] + tz * d[2];
      if (along > -0.5 && along < end && Math.hypot(tx - d[0] * along, ty - d[1] * along, tz - d[2] * along) < 1.0) { end = Math.max(0, along); victim = q; }
    }
    for (const v of g.vehicles) {           // enemy vehicles stop it too
      if (v.team === s.team || v.x == null) continue;
      const tx = v.x - s.x, ty = v.y + 1.2 - s.y, tz = v.z - s.z, along = tx * d[0] + ty * d[1] + tz * d[2];
      if (along > -0.5 && along < end && Math.hypot(tx - d[0] * along, ty - d[1] * along, tz - d[2] * along) < 2.2) { end = Math.max(0, along); victim = null; }
    }
    s.flown += end;
    const ex = s.x + d[0] * end, ey = s.y + d[1] * end, ez = s.z + d[2] * end;
    const boom = end < len - 1e-6 || hit.hit;
    s.x = ex; s.y = ey; s.z = ez;
    if (boom) {
      s.dead = true;
      const owner = g.players.has(s.owner) ? g.players.get(s.owner) : null;
      if (victim) g.damage(victim, owner, S.direct, 'cannon', false);
      g.explodeAt(ex, ey + 0.2, ez, S.radius, S.splash, owner ? owner.id : null, 'cannon');
    } else if (s.flown > S.range || Math.abs(s.x) > g.world.half + 60 || Math.abs(s.z) > g.world.half + 60 || s.y < g.world.floorY - 1) s.dead = true;
  }
  g.shells = g.shells.filter(s => !s.dead);
}

export function stepVehicles(g, dt) {
  const now = g.time;
  stepShells(g, dt);
  for (const v of g.vehicles) {
    v.lastX = v.x; v.lastZ = v.z;
    const rider = g.players.get(v.rider);
    const riding = rider && rider.alive && rider.ride && rider.ride.id === v.id;
    if (v.phase === 'auto') {
      const s = samplePath(v, now);
      v.x = s.x; v.y = s.y; v.z = s.z; v.yaw = s.yaw;
      if (now >= v.t0 + v.dur) {
        if (riding && !v.isBot) {
          v.phase = 'drive'; v.driveUntil = now + DRIVE_TIME; v.speed = 0;
          rider.ride.phase = 'drive'; rider.ride.until = v.driveUntil;
          g.events.push({ type: 'drive', id: rider.id, kind: v.kind, until: v.driveUntil, x: v.x, y: v.y, z: v.z, yaw: v.yaw });
        } else if (riding) dismount(g, v, rider);
        else { v.phase = 'parked'; v.parkUntil = now + 4; }
      }
    } else if (v.phase === 'drive') {
      if (!riding) { v.phase = 'parked'; v.parkUntil = now + 4; }
      else {
        if (rider.ctrl !== 'remote') driveStep(g.world, g.map, v, rider.input || {}, dt, g.vehicles.filter(o => o !== v && o.x != null).map(o => ({ x: o.x, z: o.z, r: o.spec.radius })));
        v.turret = rider.yaw;
        // ramming (jeep/tank): any enemy you drive into dies instantly, and you bail out automatically
        let rammed = null;
        if (v.kind !== 'boat') {
          const moving = Math.abs(v.speed) > 2.5 || (v.lastX != null && Math.hypot(v.x - v.lastX, v.z - v.lastZ) / dt > 2.5);
          if (moving) for (const q of g.players.values()) {
            if (!q.alive || q.team === v.team || q.ride) continue;
            if (Math.hypot(q.x - v.x, q.z - v.z) < v.spec.radius + 0.7 && Math.abs(q.y - v.y) < 2.5) { rammed = q; break; }
          }
        }
        if (rammed) {
          g.kill(rammed, rider, 'ram', false);
          g.events.push({ type: 'ram', id: rider.id, v: rammed.id, x: +rammed.x.toFixed(1), y: +rammed.y.toFixed(1), z: +rammed.z.toFixed(1) });
          dismount(g, v, rider);
        } else if (now >= v.driveUntil || (rider.input && rider.input.bail)) dismount(g, v, rider);
      }
    }
    if (riding && rider.ride) {
      const vx = (v.x - rider.x) / Math.max(dt, 1e-3), vz = (v.z - rider.z) / Math.max(dt, 1e-3);
      rider.x = v.x; rider.y = v.y + v.spec.seat; rider.z = v.z; rider.vx = vx; rider.vz = vz; rider.vy = 0; rider.onGround = true;
    } else if (rider && rider.ride && rider.ride.id === v.id && !rider.alive) rider.ride = null;
    if (v.phase === 'parked' && now > v.parkUntil) v.dead = true;
  }
  g.vehicles = g.vehicles.filter(v => !v.dead);
}

export function vehicleEnts(g) {
  const r = x => Math.round(x * 100) / 100;
  const kinds = { jeep: 'J', tank: 'T', boat: 'B' };
  return g.vehicles.filter(v => v.x != null).map(v => [kinds[v.kind], v.id, r(v.x), r(v.y), r(v.z), r(v.yaw), v.team, r(v.turret - v.yaw)])
    .concat((g.shells || []).map(s => ['S', s.id, r(s.x), r(s.y), r(s.z), r(Math.atan2(-s.vx, -s.vz)), s.team, r(Math.atan2(s.vy, Math.hypot(s.vx, s.vz)))]));
}

// Bots pick an insertion (boat only where the map has water).
export function botInsertion(g) {
  const r = Math.random();
  if (r < 0.45) return 'heli';
  if (r < 0.65) return 'jeep';
  if (r < 0.82) return 'tank';
  return (g.map.water || []).length ? 'boat' : 'jeep';
}

export const riderEye = p => p.y + EYE_H;
