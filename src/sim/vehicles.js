// Insertion vehicles: jeeps, tanks and boats carry a spawning player along a scripted route, then drop
// them off. Riders can look around and shoot the whole time; the vehicles fight too (jeep/boat machine
// guns, tank cannon) and give the rider armour.
import { EYE_H } from './constants.js';
import { WEAPONS } from './weapons.js';

export const INSERTIONS = [
  { id: 'heli', label: 'Helicopter', icon: '🚁', desc: 'Skydive + parachute over your base' },
  { id: 'jeep', label: 'Jeep', icon: '🚙', desc: 'Fast push forward · mounted MG' },
  { id: 'tank', label: 'Tank', icon: '🛡️', desc: 'Slow, armoured · cannon' },
  { id: 'boat', label: 'Boat', icon: '🚤', desc: 'Flank through the waterways' },
];

const SPEC = {
  jeep: { speed: 15, len: 46, seat: 1.15, armor: 0.8, width: 1.4, gun: 'vmg', rate: 0.13, range: 55 },
  tank: { speed: 6.5, len: 30, seat: 2.3, armor: 0.4, width: 1.9, gun: 'cannon', rate: 3.2, range: 75 },
  boat: { speed: 10, len: 0, seat: 0.75, armor: 0.8, width: 1.2, gun: 'vmg', rate: 0.15, range: 55 },
};

WEAPONS.vmg = { id: 'vmg', name: 'Mounted MG', dmg: 6, head: 1.5, rate: 0.13, auto: true, mag: 999, reload: 0, spread: 0.035, pellets: 1, near: 20, far: 55, minF: 0.6, recoil: 0, range: 60, hidden: true };
WEAPONS.cannon = { id: 'cannon', name: 'Tank Cannon', dmg: 0, head: 1, rate: 2.2, auto: false, mag: 999, reload: 0, spread: 0.01, pellets: 1, near: 100, far: 200, minF: 1, recoil: 0, range: 120, hidden: true };

export function initVehicles(g) { g.vehicles = []; }

const ease = t => t * t * (3 - 2 * t);

// Build a polyline [[x,y,z],...] for a ground vehicle from the team's corner toward the map centre,
// following terrain height, stopping before obstacles. Tries a few headings, keeps the longest.
function groundRoute(g, zone, spec) {
  const w = g.world, zs = g.map.spawns[zone];
  const cx = zs.reduce((a, s) => a + s.x, 0) / zs.length, cz = zs.reduce((a, s) => a + s.z, 0) / zs.length;
  const base = Math.atan2(-cx, -cz);
  let best = null;
  for (const off of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
    const a = base + off, dx = Math.sin(a), dz = Math.cos(a);
    const pts = [];
    let lastY = w.groundBelow(cx, 50, cz, spec.width);
    for (let s = 0; s <= spec.len; s += 1.5) {
      const x = cx + dx * s, z = cz + dz * s;
      const y = w.groundBelow(x, lastY + 0.7, z, spec.width);
      if (Math.abs(y - lastY) > 0.65 || w.collide(x, y + 0.3, z, spec.width * 0.8, 1.6)) break;
      pts.push([x, y, z]); lastY = y;
    }
    if (!best || pts.length > best.length) best = pts;
  }
  return best && best.length >= 8 ? best : null;
}

// Boat: ride along the waterway whose start is nearest to the team's base, to the waterway's drop point.
function boatRoute(g, zone) {
  const water = g.map.water || [];
  if (!water.length) return null;
  const zs = g.map.spawns[zone];
  const cx = zs.reduce((a, s) => a + s.x, 0) / zs.length, cz = zs.reduce((a, s) => a + s.z, 0) / zs.length;
  let best = null, bd = 1e9;
  for (const wa of water) for (const route of wa.routes) {
    for (const r of [route, [...route].reverse()]) {
      const d = Math.hypot(r[0][0] - cx, r[0][1] - cz);
      if (d < bd) { bd = d; best = { r, y: wa.y }; }
    }
  }
  if (!best) return null;
  // densify
  const pts = [];
  for (let i = 0; i < best.r.length - 1; i++) {
    const [ax, az] = best.r[i], [bx, bz] = best.r[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 1.5));
    for (let k = 0; k < n; k++) pts.push([ax + (bx - ax) * k / n, best.y - 0.15, az + (bz - az) * k / n]);
  }
  const l = best.r[best.r.length - 1]; pts.push([l[0], best.y - 0.15, l[1]]);
  return pts;
}

export function measure(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]));
  return cum;
}

export function samplePath(v, t) {
  const u = Math.max(0, Math.min(1, (t - v.t0) / v.dur));
  const s = ease(u) * v.cum[v.cum.length - 1];
  let i = 1;
  while (i < v.cum.length - 1 && v.cum[i] < s) i++;
  const a = v.path[i - 1], b = v.path[i];
  const seg = v.cum[i] - v.cum[i - 1] || 1, k = Math.max(0, Math.min(1, (s - v.cum[i - 1]) / seg));
  return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, z: a[2] + (b[2] - a[2]) * k, yaw: Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])), u };
}

/** Try to start a vehicle insertion for p at spawn zone. Returns true if p is now riding. */
export function startRide(g, p, kind, zone) {
  const spec = SPEC[kind];
  if (!spec) return false;
  const path = kind === 'boat' ? boatRoute(g, zone) : groundRoute(g, zone, spec);
  if (!path) return false;
  const cum = measure(path);
  const len = cum[cum.length - 1];
  const v = { id: 'v' + g.entSeq++, kind, team: p.team, rider: p.id, path, cum, t0: g.time + 0.4, dur: len / spec.speed * 1.35 + 0.6,
    spec, next: g.time + 1, turret: 0, parkUntil: 0 };
  v.parkUntil = v.t0 + v.dur + 5;
  g.vehicles.push(v);
  const s = samplePath(v, g.time);
  p.ride = { id: v.id, kind, until: v.t0 + v.dur, armor: spec.armor };
  Object.assign(p, { x: s.x, y: s.y + spec.seat, z: s.z, yaw: s.yaw, drop: false, onGround: true });
  g.events.push({ type: 'ride', id: p.id, kind, v: v.id });
  return true;
}

export function stepVehicles(g, dt) {
  const now = g.time;
  for (const v of g.vehicles) {
    const s = samplePath(v, now);
    v.x = s.x; v.y = s.y; v.z = s.z; v.yaw = s.yaw;
    const rider = g.players.get(v.rider);
    // carry the rider
    if (rider && rider.ride && rider.ride.id === v.id) {
      if (!rider.alive) rider.ride = null;
      else if (now < rider.ride.until) {
        const vx = (s.x - (rider.x)) / Math.max(dt, 1e-3), vz = (s.z - rider.z) / Math.max(dt, 1e-3);
        rider.x = s.x; rider.y = s.y + v.spec.seat; rider.z = s.z; rider.vx = vx; rider.vz = vz; rider.vy = 0; rider.onGround = true;
      } else {
        // dismount beside the vehicle
        const sx = Math.cos(v.yaw) * 2.2, sz = -Math.sin(v.yaw) * 2.2;
        const nx = s.x + sx, nz = s.z + sz;
        const ny = g.world.groundBelow(nx, s.y + 2, nz);
        if (!g.world.collide(nx, ny + 0.05, nz)) { rider.x = nx; rider.z = nz; rider.y = ny; }
        else rider.y = s.y + v.spec.seat;
        rider.ride = null; rider.vy = 2;
        g.events.push({ type: 'dismount', id: rider.id, kind: v.kind, x: +rider.x.toFixed(2), y: +rider.y.toFixed(2), z: +rider.z.toFixed(2) });
      }
    }
    // vehicle weapons: fire at the nearest visible enemy while the ride lasts (and while parked)
    if (now >= v.next && now < v.t0 + v.dur && rider && rider.alive && rider.ride && rider.ride.id === v.id) {
      v.next = now + v.spec.rate;
      const ox = v.x, oy = v.y + (v.kind === 'tank' ? 2.4 : 1.6), oz = v.z;
      let best = null, bd = v.spec.range;
      for (const q of g.players.values()) {
        if (!q.alive || q.team === v.team) continue;
        const d = Math.hypot(q.x - ox, q.z - oz);
        if (d < bd && g.world.los(ox, oy, oz, q.x, q.y + 1.1, q.z)) { bd = d; best = q; }
      }
      if (best) {
        const tx = best.x - ox, ty = best.y + 1.1 - oy, tz = best.z - oz, l = Math.hypot(tx, ty, tz);
        v.turret = Math.atan2(-tx, -tz);
        if (v.kind === 'tank') {
          const d = [tx / l, ty / l, tz / l];
          const hit = g.world.raycast(ox, oy, oz, d[0], d[1], d[2], l + 2);
          const end = Math.min(hit.t, l);
          g.events.push({ type: 'shot', s: rider.id, w: 'cannon', o: [ox, oy, oz], e: [[ox + d[0] * end, oy + d[1] * end, oz + d[2] * end, 1]], src: 'vehicle' });
          g.explodeAt(ox + d[0] * end, oy + d[1] * end, oz + d[2] * end, 4.2, 85, rider.id, 'cannon');
        } else {
          const sp = WEAPONS.vmg.spread;
          const dir = [tx / l + (Math.random() - 0.5) * sp * 2, ty / l + (Math.random() - 0.5) * sp * 2, tz / l + (Math.random() - 0.5) * sp * 2];
          const dl = Math.hypot(...dir);
          g.fireShot(rider, [ox, oy, oz], [dir.map(x => x / dl)], 'vmg', 0, 'vehicle');
        }
      }
    }
    if (now > v.parkUntil) v.dead = true;
  }
  g.vehicles = g.vehicles.filter(v => !v.dead);
}

export function vehicleEnts(g) {
  const r = x => Math.round(x * 100) / 100;
  const kinds = { jeep: 'J', tank: 'T', boat: 'B' };
  return g.vehicles.filter(v => v.x != null).map(v => [kinds[v.kind], v.id, r(v.x), r(v.y), r(v.z), r(v.yaw), v.team, r(v.turret - v.yaw)]);
}

// Bots pick an insertion (boat only where the map has water).
export function botInsertion(g) {
  const r = Math.random();
  if (r < 0.4) return 'heli';
  if (r < 0.6) return 'jeep';
  if (r < 0.8) return 'tank';
  return (g.map.water || []).length ? 'boat' : 'jeep';
}

export const riderEye = p => p.y + EYE_H;
