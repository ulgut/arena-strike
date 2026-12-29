// Map-building kit shared by the procedural generator: box builder, spawns, bunkers, tunnels, decor, pickups.
// Everything is axis-aligned boxes so collision, raycasts and nav stay simple.

// Small seeded PRNG (mulberry32): the same seed builds the same map on every machine.
export function rng(seed) {
  let a = seed >>> 0;
  const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (lo, hi) => lo + r() * (hi - lo);
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.pick = arr => arr[Math.floor(r() * arr.length)];
  r.chance = p => r() < p;
  return r;
}

export function builder(size, floorY = 0) {
  const boxes = [];
  const half = size / 2;
  const B = (x0, z0, x1, z1, y0, y1, mat, tint, extra) => {
    boxes.push({
      minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
      minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1),
      minY: Math.min(y0, y1), maxY: Math.max(y0, y1),
      mat, tint, ...(extra || {}),
    });
  };
  // Solid stairs over footprint; dir: '+x','-x','+z','-z' = direction of ascent.
  const S = (x0, z0, x1, z1, dir, y0, y1, mat = 'concrete', tint) => {
    const ax = dir[1], sgn = dir[0] === '+' ? 1 : -1;
    const lo = ax === 'x' ? Math.min(x0, x1) : Math.min(z0, z1);
    const hi = ax === 'x' ? Math.max(x0, x1) : Math.max(z0, z1);
    const n = Math.max(1, Math.round(hi - lo));
    const rise = (y1 - y0) / n;
    for (let i = 0; i < n; i++) {
      const a = sgn > 0 ? lo + i : hi - i - 1;
      const top = y0 + rise * (i + 1);
      if (ax === 'x') B(a, z0, a + 1, z1, y0, top, mat, tint, { stair: 1 });
      else B(x0, a, x1, a + 1, y0, top, mat, tint, { stair: 1 });
    }
  };
  // Mirror helper: run fn for each quadrant with transformed B/S.
  const Q = (fn, quads = [[1, 1], [-1, 1], [1, -1], [-1, -1]]) => {
    for (const [sx, sz] of quads) {
      const b = (x0, z0, x1, z1, y0, y1, mat, tint, extra) => B(x0 * sx, z0 * sz, x1 * sx, z1 * sz, y0, y1, mat, tint, extra);
      const s = (x0, z0, x1, z1, dir, y0, y1, mat, tint) => {
        const sg = dir[1] === 'x' ? sx : sz;
        const nd = (dir[0] === '+' ? sg : -sg) > 0 ? '+' + dir[1] : '-' + dir[1];
        S(x0 * sx, z0 * sz, x1 * sx, z1 * sz, nd, y0, y1, mat, tint);
      };
      fn(b, s, sx, sz);
    }
  };
  // Ground slab covering the map except for rectangular holes (pits), top at y=0.
  const ground = (holes, mat) => {
    const xs = new Set([-half, half]), zs = new Set([-half, half]);
    for (const h of holes) { xs.add(h[0]); xs.add(h[2]); zs.add(h[1]); zs.add(h[3]); }
    const X = [...xs].sort((a, b) => a - b), Z = [...zs].sort((a, b) => a - b);
    for (let j = 0; j < Z.length - 1; j++) {
      let run = null;
      for (let i = 0; i < X.length - 1; i++) {
        const cx = (X[i] + X[i + 1]) / 2, cz = (Z[j] + Z[j + 1]) / 2;
        const inHole = holes.some(h => cx > h[0] && cx < h[2] && cz > h[1] && cz < h[3]);
        if (!inHole) { if (run === null) run = X[i]; }
        if (inHole || i === X.length - 2) {
          const end = inHole ? X[i] : X[i + 1];
          if (run !== null && end > run) B(run, Z[j], end, Z[j + 1], floorY, 0, mat, undefined, { ground: 1 });
          run = null;
        }
      }
    }
  };
  const walls = (h, mat, tint) => {
    B(-half, -half, half, -half + 1, floorY, h, mat, tint);
    B(-half, half - 1, half, half, floorY, h, mat, tint);
    B(-half, -half + 1, -half + 1, half - 1, floorY, h, mat, tint);
    B(half - 1, -half + 1, half, half - 1, floorY, h, mat, tint);
  };
  // Cut an opening out of every (non-ground) box overlapping [x0,x1]x[z0,z1] below yMax (tunnels, canal arches).
  const carve = (x0, z0, x1, z1, yMax) => {
    const out = [];
    for (const b of boxes) {
      if (b.ground || b.maxX <= x0 || b.minX >= x1 || b.maxZ <= z0 || b.minZ >= z1 || b.minY >= yMax) { out.push(b); continue; }
      const parts = [];
      if (b.minX < x0) parts.push({ ...b, maxX: x0 });
      if (b.maxX > x1) parts.push({ ...b, minX: x1 });
      const ix0 = Math.max(b.minX, x0), ix1 = Math.min(b.maxX, x1);
      if (b.minZ < z0) parts.push({ ...b, minX: ix0, maxX: ix1, maxZ: z0 });
      if (b.maxZ > z1) parts.push({ ...b, minX: ix0, maxX: ix1, minZ: z1 });
      if (b.maxY > yMax) parts.push({ ...b, minX: ix0, maxX: ix1, minZ: Math.max(b.minZ, z0), maxZ: Math.min(b.maxZ, z1), minY: yMax });
      out.push(...parts);
    }
    boxes.length = 0; boxes.push(...out);
  };
  return { boxes, B, S, Q, ground, walls, half, carve };
}

export function cornerSpawns(half, inset = 10) {
  const c = half - inset;
  const zone = (sx, sz) => [
    { x: sx * c, z: sz * c }, { x: sx * (c - 5), z: sz * c }, { x: sx * c, z: sz * (c - 5) },
    { x: sx * (c - 4), z: sz * (c - 4) }, { x: sx * (c - 8), z: sz * (c - 2) }, { x: sx * (c - 2), z: sz * (c - 8) },
  ];
  // team zones: 0 NW, 1 SE, 2 NE, 3 SW
  return [zone(-1, -1), zone(1, 1), zone(1, -1), zone(-1, 1)];
}

export function bunker(b, half, mat, tint) {
  const c = half - 1;
  // flank walls only; the diagonal toward the map centre stays open
  b(c - 15, c - 22, c - 6, c - 21, 0, 3, mat, tint);
  b(c - 22, c - 15, c - 21, c - 6, 0, 3, mat, tint);
}


// Ground-vehicle tunnels: one per spawn corner, cut through the outer wall where a street meets it, with a real
// roofed tunnel outside (lamps, road). The vehicle comes in and faces straight down that street.
// openings: [{ axis: 'x'|'z', ox, oz, inX, inZ }] in zone order (NW, SE, NE, SW).
export function addTunnels(m, openings) {
  const half = m.size / 2;
  const solid = m.boxes.filter(b => !b.ground && !b.outside && b.maxY > 0.05 && b.minY < 2.5);
  const hasGround = (x, z) => m.boxes.some(b => b.ground && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);
  const blocked = (x, z, r) => !hasGround(x, z) || solid.some(b => x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ);
  m.tunnels = [];
  for (const o of openings) {
    const sx = Math.sign(o.ox) || 1, sz = Math.sign(o.oz) || 1;
    const sx0 = o.ox + o.inX * 4.5, sz0 = o.oz + o.inZ * 4.5, dx = o.inX, dz = o.inZ;
    let clear = 0;
    for (let s = 0; s < half * 2 - 10; s += 1.5) { if (blocked(sx0 + dx * s, sz0 + dz * s, 1.8)) break; clear = s; }
    const w = 3, H = 4.5, L = 40;
    const box = (a0, a1, c0, c1, y0, y1, mat, tint, extra) => {     // a = along the tunnel (outward), c = across
      const ax = o.axis === 'x' ? sx : sz;
      const A0 = ax * (half + a0), A1 = ax * (half + a1), C0 = (o.axis === 'x' ? o.oz : o.ox) + c0, C1 = (o.axis === 'x' ? o.oz : o.ox) + c1;
      const b = o.axis === 'x'
        ? { minX: Math.min(A0, A1), maxX: Math.max(A0, A1), minZ: C0, maxZ: C1 }
        : { minZ: Math.min(A0, A1), maxZ: Math.max(A0, A1), minX: C0, maxX: C1 };
      m.boxes.push({ ...b, minY: y0, maxY: y1, mat, tint, outside: 1, ...(extra || {}) });
    };
    if (o.axis === 'x') carveBoxes(m, sx > 0 ? half - 1.5 : -half, o.oz - w, sx > 0 ? half : -half + 1.5, o.oz + w, H);
    else carveBoxes(m, o.ox - w, sz > 0 ? half - 1.5 : -half, o.ox + w, sz > 0 ? half : -half + 1.5, H);
    box(0, L, -w - 0.8, -w, 0, H, 'concrete', 0x3c4046);
    box(0, L, w, w + 0.8, 0, H, 'concrete', 0x3c4046);
    box(0, L - 6, -w - 0.8, w + 0.8, H, H + 0.9, 'concrete', 0x2e3136);
    box(0, L + 12, -w, w, -0.3, 0.02, 'asphalt', 0x2a2a30, { noCollide: true });
    for (let a = 2; a < L - 6; a += 4) box(a, a + 0.9, -0.35, 0.35, H - 0.12, H - 0.02, 'neon', 0xffb860, { noCollide: true, lamp: 1 });
    box(-0.2, 0, -w - 0.8, w + 0.8, H, H + 0.25, 'neon', 0xff7a30, { noCollide: true });
    m.tunnels.push({
      start: [o.ox - o.inX * (L + 8), o.oz - o.inZ * (L + 8)], mouth: [o.ox, o.oz], inside: [sx0 + dx * 14, sz0 + dz * 14],
      dir: [dx, dz], clear: Math.round(clear),
    });
  }
  return m;
}
export function carveBoxes(m, x0, z0, x1, z1, yMax) {
  const out = [];
  for (const b of m.boxes) {
    if (b.ground || b.maxX <= x0 || b.minX >= x1 || b.maxZ <= z0 || b.minZ >= z1 || b.minY >= yMax) { out.push(b); continue; }
    if (b.minX < x0) out.push({ ...b, maxX: x0 });
    if (b.maxX > x1) out.push({ ...b, minX: x1 });
    const ix0 = Math.max(b.minX, x0), ix1 = Math.min(b.maxX, x1);
    if (b.minZ < z0) out.push({ ...b, minX: ix0, maxX: ix1, maxZ: z0 });
    if (b.maxZ > z1) out.push({ ...b, minX: ix0, maxX: ix1, minZ: z1 });
    if (b.maxY > yMax) out.push({ ...b, minX: ix0, maxX: ix1, minZ: Math.max(b.minZ, z0), maxZ: Math.min(b.maxZ, z1), minY: yMax });
  }
  m.boxes = out;
}

// Spatial hash of boxes for fast "is this spot open?" checks while generating.
function boxIndex(boxes, cell = 8) {
  const g = new Map(), key = (i, j) => i * 100003 + j;
  for (const b of boxes) {
    for (let i = Math.floor(b.minX / cell); i <= Math.floor(b.maxX / cell); i++) for (let j = Math.floor(b.minZ / cell); j <= Math.floor(b.maxZ / cell); j++) {
      const k = key(i, j); if (!g.has(k)) g.set(k, []); g.get(k).push(b);
    }
  }
  return (x0, z0, x1, z1, fn) => {
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
      const l = g.get(key(i, j)); if (l) for (const b of l) if (fn(b)) return true;
    }
    return false;
  };
}
function openTests(m) {
  const q = boxIndex(m.boxes);
  const solidAt = (x0, z0, x1, z1, yLo = 0.01, yHi = 3) => q(x0, z0, x1, z1, b => !b.ground && x0 < b.maxX && x1 > b.minX && z0 < b.maxZ && z1 > b.minZ && b.maxY > yLo && b.minY < yHi);
  const groundAt = (x, z) => q(x, z, x, z, b => b.ground && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);
  const nearLane = (x, z, r) => (m.tunnels || []).some(t => {
    const px = x - t.mouth[0], pz = z - t.mouth[1], along = px * t.dir[0] + pz * t.dir[1], across = Math.abs(px * t.dir[1] - pz * t.dir[0]);
    return along > -6 && along < 90 && across < r;
  });
  return { solidAt, groundAt, nearLane };
}

// Battlefield decor: burnt-out tanks, crashed helicopters, fires (count scales with map area). Wrecks get an
// invisible collision box (cover + bot navigation). Spots on structures, pits, spawns or vehicle lanes are skipped.
export function addDecor(m, r) {
  m.decor = [];
  const { solidAt, groundAt, nearLane } = openTests(m);
  const k = (m.size / 280) ** 2;
  const want = { tank: Math.round(4 * k), heli: Math.round(3 * k), fire: Math.round(6 * k) }, have = { tank: 0, heli: 0, fire: 0 };
  const half = m.size / 2 - 12;
  for (let i = 0; i < 3000 && (have.tank < want.tank || have.heli < want.heli || have.fire < want.fire); i++) {
    const kind = ['tank', 'heli', 'fire'][i % 3];
    if (have[kind] >= want[kind]) continue;
    const x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half, yaw = r() * Math.PI * 2;
    if (!groundAt(x, z) || nearLane(x, z, 7) || m.spawns.flat().some(s => Math.hypot(s.x - x, s.z - z) < 16)) continue;
    const q = Math.round(yaw / (Math.PI / 2)) & 1;
    const [w, d, h] = kind === 'tank' ? [3.4, 6.4, 2.3] : kind === 'heli' ? [3.2, 8.5, 2.8] : [1.6, 1.6, 0.6];
    const s = 1;   // collision footprint = the wreck model
    const hw = (q ? d : w) * s / 2, hd = (q ? w : d) * s / 2;
    const box = { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: 0, maxY: h, mat: 'concrete', hidden: true, decor: kind };
    if (solidAt(box.minX - 1, box.minZ - 1, box.maxX + 1, box.maxZ + 1, 0.01, 2.5)) continue;
    if (!groundAt(box.minX, box.minZ) || !groundAt(box.maxX, box.maxZ)) continue;
    if (m.decor.some(dd => Math.hypot(dd.x - x, dd.z - z) < 18)) continue;
    have[kind]++;
    if (kind !== 'fire') m.boxes.push(box);
    m.decor.push({ kind, x, z, s, yaw: q ? Math.PI / 2 + (yaw - Math.round(yaw / (Math.PI / 2)) * Math.PI / 2) * 0.3 : (yaw - Math.round(yaw / (Math.PI / 2)) * Math.PI / 2) * 0.3 + (Math.round(yaw / Math.PI) & 1) * Math.PI });
  }
  return m;
}

// Health packs, power orbs and spare weapons scattered over open ground (count scales with map area).
export function addPickups(m, r) {
  const { solidAt, groundAt } = openTests(m);
  const k = (m.size / 280) ** 2;
  const half = m.size / 2 - 12;
  const open = (x, z) => !solidAt(x - 1.5, z - 1.5, x + 1.5, z + 1.5) && groundAt(x, z)
    && !m.pickups.some(p => Math.hypot(p.x - x, p.z - z) < 16) && !m.spawns.flat().some(s => Math.hypot(s.x - x, s.z - z) < 12);
  const want = [];
  for (let i = 0; i < Math.round(8 * k); i++) want.push(['health']);
  for (let i = 0; i < Math.round(2 * k); i++) want.push(['power', 'damage'], ['power', 'speed'], ['power', 'health']);
  for (let i = 0; i < Math.round(2 * k); i++) want.push(['weapon', 'shotgun'], ['weapon', 'smg'], ['weapon', 'sniper']);
  for (let i = 0; i < 6000 && want.length; i++) {
    const x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half;
    if (!open(x, z)) continue;
    const [kind, p] = want.shift();
    m.pickups.push(kind === 'weapon' ? { kind, w: p, x, z, y: 0 } : p ? { kind, p, x, z, y: 0.5 } : { kind, x, z, y: 0.5 });
  }
  return m;
}
