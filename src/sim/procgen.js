// Procedural maps. A seeded generator lays the arena out as a grid of blocks separated by streets, fills each
// block with a themed module (randomly picked, rotated and varied), runs a boat canal across the middle (with
// entrances from outside the walls), cuts vehicle tunnels where streets meet the outer wall, then scatters cover,
// wrecks and pickups. Same (theme, seed, size) => same map on every machine.
import { rng, builder, cornerSpawns, bunker, addTunnels, addDecor, addPickups } from './mapkit.js';

const BLOCK = 44, ROAD = 12, PITCH = BLOCK + ROAD;

// Local block coordinates are [-22, 22]^2; rot turns the module by 90-degree steps.
function blockKit(m, cx, cz, rot, holes, pickups) {
  const R = (x, z) => rot === 0 ? [x, z] : rot === 1 ? [-z, x] : rot === 2 ? [-x, -z] : [z, -x];
  const b = (x0, z0, x1, z1, y0, y1, mat, tint, extra) => { const a = R(x0, z0), c = R(x1, z1); m.B(cx + a[0], cz + a[1], cx + c[0], cz + c[1], y0, y1, mat, tint, extra); };
  const V = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] };
  const dirMap = d => { const w = R(...V[d]); return w[0] > 0.5 ? '+x' : w[0] < -0.5 ? '-x' : w[1] > 0.5 ? '+z' : '-z'; };
  const s = (x0, z0, x1, z1, dir, y0, y1, mat, tint) => { const a = R(x0, z0), c = R(x1, z1); m.S(cx + a[0], cz + a[1], cx + c[0], cz + c[1], dirMap(dir), y0, y1, mat, tint); };
  const hole = (x0, z0, x1, z1) => { const a = R(x0, z0), c = R(x1, z1); holes.push([cx + Math.min(a[0], c[0]), cz + Math.min(a[1], c[1]), cx + Math.max(a[0], c[0]), cz + Math.max(a[1], c[1])]); };
  const pk = o => { const a = R(o.x, o.z); pickups.push({ ...o, x: cx + a[0], z: cz + a[1] }); };
  return { b, s, hole, pk };
}

const CONTAINER_TINTS = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd0812a, 0x8a3fb5, 0x2f9a9a];
const crates = (k, r, n, x0, z0, x1, z1) => {
  for (let i = 0; i < n; i++) {
    const x = r.range(x0, x1), z = r.range(z0, z1), sz = r.pick([1.5, 2]);
    k.b(x, z, x + sz, z + sz, 0, 1.5, 'crate');
    if (r.chance(0.3)) k.b(x, z, x + sz, z + sz, 1.5, 3, 'crate');
  }
};

// ------------------------------------------------------------------ industrial (Foundry)
const INDUSTRIAL = {
  yard(k, r) {
    for (const z of [-17, -7, 3, 13]) {
      let x = -21 + r.range(0, 4);
      while (x < 12) {
        const len = r.pick([6, 12, 12]), t = r.pick(CONTAINER_TINTS);
        if (r.chance(0.8)) {
          k.b(x, z, x + len, z + 2.5, 0, 2.5, 'container', t);
          if (r.chance(0.35)) k.b(x, z, x + 6, z + 2.5, 2.5, 5, 'container', r.pick(CONTAINER_TINTS));
        }
        x += len + r.range(4, 7);
      }
    }
    k.s(-22, -12, -17, -9.5, '+x', 0, 2.5, 'metal');
    k.b(-17, -12, -5, -9.5, 0, 2.5, 'container', r.pick(CONTAINER_TINTS));
    crates(k, r, 4, -20, -20, 18, 18);
  },
  warehouse(k, r) {
    const X = 18, Z = 12, H = 6, t = r.pick([0x8a8f96, 0x9a8a72, 0x6f7d8c]);
    const wall = (x0, z0, x1, z1, along) => {   // wall with a 4 m door at a random spot
      const lo = along === 'x' ? x0 : z0, hi = along === 'x' ? x1 : z1, d = r.range(lo + 4, hi - 8);
      if (along === 'x') { k.b(x0, z0, d, z1, 0, H - 0.4, 'metal', t); k.b(d + 4, z0, x1, z1, 0, H - 0.4, 'metal', t); k.b(d, z0, d + 4, z1, 3.2, H - 0.4, 'metal', t); }
      else { k.b(x0, z0, x1, d, 0, H - 0.4, 'metal', t); k.b(x0, d + 4, x1, z1, 0, H - 0.4, 'metal', t); k.b(x0, d, x1, d + 4, 3.2, H - 0.4, 'metal', t); }
    };
    wall(-X, -Z, X, -Z + 0.6, 'x'); wall(-X, Z - 0.6, X, Z, 'x');
    wall(-X, -Z + 0.6, -X + 0.6, Z - 0.6, 'z'); wall(X - 0.6, -Z + 0.6, X, Z - 0.6, 'z');
    k.b(-X, -Z, X, Z, H - 0.4, H, 'metal', 0x5b6570);                 // roof
    k.s(-X, -Z - 2.4, -X + 12, -Z, '+x', 0, H, 'metal');                 // outside stairs up to the roof
    k.b(-4, -Z, 4, -Z + 0.3, H, H + 0.9, 'metal', 0x444c55);            // a bit of roof cover
    k.b(6, 4, 9, 7, H, H + 1.4, 'metal', 0x8a8f96);
    crates(k, r, 6, -X + 2, -Z + 2, X - 4, Z - 4);
    k.pk({ kind: 'weapon', w: 'sniper', x: 0, z: 3, y: H });
  },
  tower(k, r) {
    k.b(-8, -8, 8, 8, 4.4, 5, 'metal', 0x7d8590);
    for (const [x, z] of [[-8, -8], [6, -8], [-8, 6], [6, 6]]) k.b(x, z, x + 2, z + 2, 0, 4.4, 'concrete');
    k.s(8, -2, 18, 2, '-x', 0, 5, 'metal');
    k.s(-18, -2, -8, 2, '+x', 0, 5, 'metal');
    for (const sz of [-1, 1]) { k.b(-8, sz * 8, -3, sz * 7.6, 5, 6.1, 'metal', 0x5b6570); k.b(3, sz * 8, 8, sz * 7.6, 5, 6.1, 'metal', 0x5b6570); }
    k.b(-4, -1, 4, 7, 8.5, 9, 'metal', 0x6d7680);
    for (const [x, z] of [[-4, -1], [3.4, -1], [-4, 6.4], [3.4, 6.4]]) k.b(x, z, x + 0.6, z + 0.6, 5, 8.5, 'metal', 0x444c55);
    k.s(-1, -8, 1, -1, '+z', 5, 8.5, 'metal');
    k.b(-4, 6.6, 4, 7, 9, 10, 'metal', 0x5b6570);
    k.b(-4, -6, -1, -4.5, 0, 1.3, 'concrete', 0xb0b4b8); k.b(2, 3, 5, 4.5, 0, 1.3, 'concrete', 0xb0b4b8);
    crates(k, r, 4, -20, -20, 18, -11); crates(k, r, 3, -20, 11, 18, 18);
    k.pk({ kind: 'weapon', w: 'sniper', x: 0, z: 3, y: 9 });
  },
  pit(k, r) {
    k.hole(-16, -8, 16, 8);
    k.s(-16, -8, -8, -5, '-x', -4, 0, 'metal');
    k.s(8, 5, 16, 8, '+x', -4, 0, 'metal');
    k.b(-1.5, -8, 1.5, 8, -0.4, 0, 'metal', 0x6d7680);                // walkway over the pit
    for (const [x, z] of [[-5, -2], [4, 1], [-10, 3], [11, -4]]) { k.b(x, z, x + 1.6, z + 1.6, -4, -2.5, 'crate'); if (r.chance(0.5)) k.b(x, z, x + 1.6, z + 1.6, -2.5, -1, 'crate'); }
    k.b(-20, 12, -8, 14.5, 0, 2.5, 'container', r.pick(CONTAINER_TINTS));
    k.b(8, -14.5, 20, -12, 0, 2.5, 'container', r.pick(CONTAINER_TINTS));
    k.b(-6, 12, 6, 12.8, 0, 1.1, 'concrete', 0xc9c2a8);
    k.pk({ kind: 'weapon', w: 'shotgun', x: 0, z: -5, y: -4 });
  },
  catwalk(k, r) {
    for (const sx of [-1, 1]) {
      k.b(sx * 10, -14, sx * 16, 14, 0, 2.5, 'container', r.pick(CONTAINER_TINTS));
      k.b(sx * 10, -14, sx * 16, 2, 2.5, 5, 'container', r.pick(CONTAINER_TINTS));
    }
    k.b(-10, -4, 10, -1, 4.6, 5, 'metal', 0x6d7680);                   // catwalk between the stacks
    k.b(-10, -4, 10, -4.3, 5, 6, 'metal', 0x5b6570); k.b(-10, -1, 10, -0.7, 5, 6, 'metal', 0x5b6570);
    k.b(16, 2, 18, 14, 0, 0.01, 'concrete');
    k.s(16, -14, 20, -4, '-z', 0, 5, 'metal');
    k.b(16, -4, 20, 2, 4.6, 5, 'metal', 0x6d7680);
    crates(k, r, 5, -8, 4, 8, 18);
  },
  lot(k, r) {
    for (let i = 0; i < 7; i++) {
      const x = r.range(-20, 16), z = r.range(-20, 16);
      if (r.chance(0.5)) k.b(x, z, x + 3, z + 0.8, 0, 1.1, 'concrete', 0xc9c2a8); else k.b(x, z, x + 0.8, z + 3, 0, 1.1, 'concrete', 0xc9c2a8);
    }
    crates(k, r, 6, -20, -20, 18, 18);
    k.b(-4, -4, 4, 4, 0, 0.6, 'concrete', 0x9aa0a6);
  },
};

// ------------------------------------------------------------------ desert (Canyon)
const SAND = 0xd8b98a, ROCK = 0xa36d45;
const DESERT = {
  mesa(k, r) {
    k.b(-18, -14, 18, 12, 0, 4, 'rock', 0xb07a50);
    k.s(-3, 12, 3, 20, '-z', 0, 4, 'sandstone');
    k.s(18, -8, 26, -4, '-x', 0, 4, 'sandstone');
    k.b(-14, -10, -6, -9, 4, 7, 'sandstone', SAND); k.b(2, -10, 10, -9, 4, 6, 'sandstone', SAND);
    k.b(-14, -9, -13, -2, 4, 7, 'sandstone', SAND); k.b(-4, 4, 4, 5, 4, 5.2, 'sandstone', SAND);
    k.b(-1, -5, 1, -3, 4, 5.5, 'crate');
    k.pk({ kind: 'weapon', w: 'sniper', x: 8, z: 0, y: 4 });
  },
  temple(k, r) {
    const t = 0xcfae80;
    k.b(-8, -8, 8, -7, 0, 5, 'sandstone', t); k.b(-8, 7, 0, 8, 0, 5, 'sandstone', t); k.b(4, 7, 8, 8, 0, 5, 'sandstone', t);
    k.b(-8, -7, -7, -2, 0, 5, 'sandstone', t); k.b(-8, 2, -7, 7, 0, 5, 'sandstone', t); k.b(7, -7, 8, 7, 0, 5, 'sandstone', t);
    k.b(-8, -8, 8, 0, 4.5, 5, 'sandstone', 0xbf9d70); k.b(0, 0, 8, 8, 4.5, 5, 'sandstone', 0xbf9d70);
    k.b(-8, -8, 8, -7.6, 5, 6, 'sandstone', t);
    k.s(8, -6, 17, -3, '-x', 0, 4.5, 'sandstone');
    k.b(-4, -4, -2, -2, 0, 1.4, 'crate'); k.b(2, 3, 4, 5, 0, 1.2, 'sandstone');
    for (const [x, z] of [[-16, -16], [14, -16], [-16, 14], [14, 14]]) k.b(x, z, x + 1.5, z + 1.5, 0, r.range(2, 5), 'sandstone', 0xe0c497);
    k.pk({ kind: 'weapon', w: 'shotgun', x: -4, z: 4, y: 0 });
  },
  plaza(k, r) {
    k.hole(-10, -10, 10, 10);
    k.s(-3, -10, 3, -4, '-z', -3, 0, 'sandstone'); k.s(-3, 4, 3, 10, '+z', -3, 0, 'sandstone');
    k.s(-10, -3, -4, 3, '-x', -3, 0, 'sandstone'); k.s(4, -3, 10, 3, '+x', -3, 0, 'sandstone');
    k.b(-1.5, -1.5, 1.5, 1.5, -4, 4, 'sandstone', SAND);
    for (const [x, z] of [[5, 5], [-7, 5], [5, -7], [-7, -7]]) k.b(x, z, x + 2, z + 1, -4, -2.8, 'sandstone', 0xc9a77a);
    for (const [x, z] of [[13, 13], [-14.5, 13], [13, -14.5], [-14.5, -14.5], [13, -1], [-14.5, -1]]) k.b(x, z, x + 1.5, z + 1.5, 0, r.range(2, 5), 'sandstone', 0xe0c497);
  },
  boulders(k, r) {
    for (let i = 0; i < 12; i++) {
      const x = r.range(-20, 16), z = r.range(-20, 16), w = r.range(2, 5), d = r.range(2, 5), h = r.pick([1.2, 1.6, 2.2, 3.4]);
      k.b(x, z, x + w, z + d, 0, h, 'rock', r.pick([ROCK, 0x99643e, 0xb07a50]));
      if (h > 2 && r.chance(0.6)) k.b(x - 1.5, z, x, z + 1.5, 0, 1.2, 'rock', ROCK);
    }
  },
  ruins(k, r) {
    for (let i = 0; i < 9; i++) {
      const x = r.range(-20, 14), z = r.range(-20, 14), len = r.range(4, 9), h = r.pick([1.4, 1.6, 3, 4.5]);
      if (r.chance(0.5)) k.b(x, z, x + len, z + 1, 0, h, 'sandstone', SAND); else k.b(x, z, x + 1, z + len, 0, h, 'sandstone', SAND);
    }
    for (let i = 0; i < 6; i++) { const x = r.range(-20, 18), z = r.range(-20, 18); k.b(x, z, x + 1.4, z + 1.4, 0, r.range(1.5, 5), 'sandstone', 0xe0c497); }
    crates(k, r, 2, -18, -18, 16, 16);
  },
  village(k, r) {
    for (const [x, z] of [[-18, -18], [4, -18], [-18, 4], [4, 4]]) {
      if (r.chance(0.15)) continue;
      const w = 12, t = r.pick([0xd2b48c, 0xc8a070, 0xe0c090]);
      k.b(x, z, x + w, z + 0.6, 0, 3, 'sandstone', t); k.b(x, z + w - 0.6, x + w, z + w, 0, 3, 'sandstone', t);
      k.b(x, z + 0.6, x + 0.6, z + w - 0.6, 0, 3, 'sandstone', t);
      k.b(x + w - 0.6, z + 0.6, x + w, z + 4, 0, 3, 'sandstone', t); k.b(x + w - 0.6, z + 7, x + w, z + w - 0.6, 0, 3, 'sandstone', t);
      k.b(x + w - 0.6, z + 4, x + w, z + 7, 2.2, 3, 'sandstone', t);
      k.b(x, z, x + w, z + w, 2.7, 3, 'sandstone', 0xbf9d70);
      k.b(x - 1.6, z + 2, x, z + 3.6, 0, 1.4, 'crate');                 // crate to climb onto the roof
    }
  },
};

// ------------------------------------------------------------------ city (Neon)
const NEON_T = [0xff2bd6, 0x00e5ff, 0xfff04a, 0x7cff4a];
const car = (k, r, x, z, along) => {
  const t = r.pick([0xc0392b, 0x2980b9, 0xe6e6e6, 0x27ae60, 0x8e44ad, 0x222222]);
  if (along === 'x') { k.b(x, z, x + 4.2, z + 1.9, 0.3, 1.3, 'metal', t); k.b(x + 1, z + 0.1, x + 3.2, z + 1.8, 1.3, 2, 'metal', 0x222831); }
  else { k.b(x, z, x + 1.9, z + 4.2, 0.3, 1.3, 'metal', t); k.b(x + 0.1, z + 1, x + 1.8, z + 3.2, 1.3, 2, 'metal', 0x222831); }
};
const CITY = {
  highrise(k, r) {
    const H = 8, nt = r.pick(NEON_T), t = r.pick([0xc8a8a0, 0x8a9aa8, 0xa89880]);
    k.b(-12, -9, 6, 9, 0, H, 'brick', t);
    k.s(-10, 9, 6, 12, '+x', 0, H, 'metal');
    k.b(-12, -9, -2, -8.4, H, H + 1, 'concrete', 0x4c4f55); k.b(5.4, -9, 6, 9, H, H + 1, 'concrete', 0x4c4f55);
    k.b(-8, -4, -5, -1, H, H + 1.6, 'metal', 0x8a8f96); k.b(0, 2, 2, 6, H, H + 1.2, 'metal', 0x8a8f96);
    k.b(-12.15, -7, -12, 7, 2.5, 3, 'neon', nt, { noCollide: true }); k.b(-12, -9.15, 6, -9, 6, 6.4, 'neon', nt, { noCollide: true });
    k.b(10, -18, 13, -16.4, 0, 1.4, 'metal', 0x2d6a4f);
    car(k, r, 12, -6, 'z'); car(k, r, 12, 4, 'z');
    k.pk({ kind: 'weapon', w: 'sniper', x: -4, z: 4, y: H });
  },
  shops(k, r) {
    for (const x of [-20, -7, 6]) {
      const t = r.pick([0x5b6b7a, 0x7a5b6b, 0x6b7a5b]);
      k.b(x, -16, x + 11, -6, 0, 3.5, 'plaster', t);
      k.b(x, -6.2, x + 11, -6, 3, 3.3, 'neon', r.pick(NEON_T), { noCollide: true });
    }
    k.b(-22, -5, -20, -3, 0, 1.2, 'crate'); k.b(-20, -5, -18, -3, 0, 2.4, 'crate');
    for (let i = 0; i < 3; i++) car(k, r, r.range(-18, 10), r.range(2, 14), r.pick(['x', 'z']));
    k.b(-4, 16, 4, 16.8, 0, 1.1, 'concrete', 0xb8b2a0);
  },
  parking(k, r) {
    for (const z of [-16, -6, 4, 14]) for (let x = -20; x < 18; x += 3) if (r.chance(0.45)) car(k, r, x, z, 'z');
    k.b(-21, -21, 21, -20.5, 0, 1, 'concrete', 0xb8b2a0);
  },
  plaza(k, r) {
    k.b(-6, -6, 6, -5.4, 0, 0.9, 'concrete', 0x8a8f96); k.b(-6, 5.4, 6, 6, 0, 0.9, 'concrete', 0x8a8f96);
    k.b(-6, -5.4, -5.4, 5.4, 0, 0.9, 'concrete', 0x8a8f96); k.b(5.4, -5.4, 6, 5.4, 0, 0.9, 'concrete', 0x8a8f96);
    k.b(-1, -1, 1, 1, 0, 3, 'plaster', 0x7a4f6b);
    k.b(-3, -16, 3, -12, 0, 2.8, 'plaster', 0x7a4f6b); k.b(-3, 12, 3, 16, 0, 2.8, 'plaster', 0x7a4f6b);
    k.b(-3, -16.15, 3, -16, 2, 2.4, 'neon', r.pick(NEON_T), { noCollide: true });
    for (const [x, z] of [[-16, -8], [-16, 6], [14, -8], [14, 6]]) k.b(x, z, x + 2.5, z + 0.8, 0, 0.9, 'metal', 0x3a3f48);
    k.pk({ kind: 'weapon', w: 'shotgun', x: 0, z: 9, y: 0 });
  },
  skybridge(k, r) {
    const H = 7;
    k.b(-20, -14, -8, 14, 0, H, 'brick', r.pick([0xc8a8a0, 0x9a8a92]));
    k.b(8, -14, 20, 14, 0, H, 'brick', r.pick([0xc8a8a0, 0x9a8a92]));
    k.b(-8, -2, 8, 2, H - 0.5, H, 'metal', 0x5d6670);
    k.b(-8, -2, 8, -1.7, H, H + 1, 'metal', 0x3d4650); k.b(-8, 1.7, 8, 2, H, H + 1, 'metal', 0x3d4650);
    k.b(-8, -1.7, 8, 1.7, H - 0.55, H - 0.5, 'neon', r.pick(NEON_T), { noCollide: true });
    k.s(-20, 14, -6, 17, '+x', 0, H, 'metal');
    k.b(-6, 14, -6.01, 17, 0, 0.01, 'concrete');
    car(k, r, -4, -12, 'z'); k.b(2, 8, 4, 10, 0, 1.4, 'crate');
  },
  alley(k, r) {
    k.b(-20, -18, -3, 18, 0, r.pick([5, 6.5]), 'brick', 0xa89080);
    k.b(3, -18, 20, 18, 0, r.pick([5, 6.5]), 'brick', 0x8a7a70);
    for (let z = -14; z < 14; z += r.range(6, 10)) k.b(-2.5, z, 0, z + 1.6, 0, 1.4, 'metal', 0x2d6a4f);
    k.b(-3.15, -10, -3, 10, 2.5, 2.9, 'neon', r.pick(NEON_T), { noCollide: true });
    k.b(-2, 17, 2, 18, 0, 0.6, 'crate');
  },
};

export const THEMES = {
  foundry: {
    id: 'foundry', name: 'Foundry', desc: 'Industrial sprawl: container yards, warehouses with roof access, towers and loading pits.',
    wall: ['concrete', 0x9aa0a6], ground: 'concrete', modules: INDUSTRIAL, weights: { yard: 3, warehouse: 2, tower: 1.2, pit: 1.2, catwalk: 1.5, lot: 1.5 },
    cover: (k, r, x, z, along) => r.chance(0.5) ? k.b(x - 1.5, z - 0.4, x + 1.5, z + 0.4, 0, 1.1, 'concrete', 0xc9c2a8) : k.b(x - 1, z - 1, x + 1, z + 1, 0, 1.5, 'crate'),
    theme: {
      skyTop: 0x5f7fa6, skyBottom: 0xcfd8e0, fog: 0xbfc8d0, fogNear: 60, fogFar: 330,
      sun: 0xfff1dc, sunInt: 2.4, sunDir: [0.5, 0.9, 0.3], hemiSky: 0xbcd3ec, hemiGround: 0x6b6256, hemiInt: 1.1,
      floorMat: 'concrete', floorTint: 0x8c9096,
    },
  },
  canyon: {
    id: 'canyon', name: 'Canyon Ruins', desc: 'Desert ruins: mesas, temples, sunken plazas, villages and a river.',
    wall: ['rock', 0xa0704a], ground: 'sand', modules: DESERT, weights: { mesa: 2, temple: 2, plaza: 1.2, boulders: 2, ruins: 2, village: 1.5 },
    cover: (k, r, x, z) => k.b(x - 1.2, z - 1.2, x + r.range(0.5, 1.5), z + r.range(0.5, 1.5), 0, r.pick([1.2, 1.6, 2.2]), 'rock', ROCK),
    theme: {
      skyTop: 0x3d6ea8, skyBottom: 0xf2c08a, fog: 0xe8c69a, fogNear: 80, fogFar: 360,
      sun: 0xffd7a0, sunInt: 2.8, sunDir: [-0.6, 0.7, 0.4], hemiSky: 0xf5d7b0, hemiGround: 0x8a5a3a, hemiInt: 1.0,
      floorMat: 'sand', floorTint: 0xd9b27c,
    },
  },
  neon: {
    id: 'neon', name: 'Neon District', desc: 'Night city: high-rises with roof access, sky bridges, alleys and a flooded canal.',
    wall: ['brick', 0x9a8a92], ground: 'asphalt', modules: CITY, weights: { highrise: 2.5, shops: 2, parking: 1.5, plaza: 1.5, skybridge: 1.5, alley: 1.5 },
    cover: (k, r, x, z, along) => along === 'x' ? car(k, r, x - 2, z - 1, 'x') : car(k, r, x - 1, z - 2, 'z'),
    theme: {
      skyTop: 0x05060f, skyBottom: 0x2a1840, fog: 0x1a1430, fogNear: 40, fogFar: 260,
      sun: 0xa8bcff, sunInt: 1.8, sunDir: [0.4, 0.8, -0.5], hemiSky: 0x8c7cf0, hemiGround: 0x3a2c48, hemiInt: 2.2,
      floorMat: 'asphalt', floorTint: 0x5a5a66, night: true,
    },
  },
};

export function generateMap(themeId, seed, size) {
  const T = THEMES[themeId] || THEMES.foundry;
  const r = rng((seed >>> 0) ^ (size * 2654435761) ^ [...T.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const m = builder(size, -4);
  const half = size / 2;
  const holes = [], pickups = [];
  // block grid, centred, with a ring road between the outer blocks and the walls
  const n = Math.floor((size - 30 + ROAD) / PITCH);
  const span = n * PITCH - ROAD, x0 = -span / 2;
  const centre = i => x0 + i * PITCH + BLOCK / 2;
  const roadCols = []; for (let i = 1; i < n; i++) roadCols.push(x0 + i * PITCH - ROAD / 2);
  // canal along the street row nearest the middle
  const canalZ = roadCols[Math.floor((roadCols.length - 1) / 2)] ?? 0;
  const names = Object.keys(T.weights), total = names.reduce((a, k) => a + T.weights[k], 0);
  const pickModule = () => { let x = r() * total; for (const k of names) { x -= T.weights[k]; if (x <= 0) return k; } return names[0]; };
  m.layout = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const corner = (i === 0 || i === n - 1) && (j === 0 || j === n - 1);
    const cx = centre(i), cz = centre(j), rot = r.int(0, 3);
    const k = blockKit(m, cx, cz, rot, holes, pickups);
    if (corner) {   // spawn yard: keep it open, a little low cover on the side toward the map
      T.cover(k, r, 6, 6, 'x'); T.cover(k, r, -8, 10, 'z');
      m.layout.push({ i, j, mod: 'spawn' });
      continue;
    }
    const mod = pickModule();
    T.modules[mod](k, r);
    m.layout.push({ i, j, mod, rot });
  }
  // boat canal: across the whole map (through arches in both side walls), bridges where streets cross it,
  // steps up out of the water along the sides
  const cw = 4;
  m.carve(-half, canalZ - cw - 1, half, canalZ + cw + 1, 40);   // keep module geometry out of the canal + its sidewalks
  holes.push([-half, canalZ - cw, half, canalZ + cw]);
  for (const x of roadCols) m.B(x - ROAD / 2, canalZ - cw, x + ROAD / 2, canalZ + cw, -0.4, 0, 'metal', 0x5d6670);
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1, xa = centre(i) - 10;
    m.S(xa, side > 0 ? canalZ + cw - 1.4 : canalZ - cw, xa + 8, side > 0 ? canalZ + cw : canalZ - cw + 1.4, '+x', -4, 0, 'concrete');
  }
  m.ground(holes, T.ground);
  m.walls(14, T.wall[0], T.wall[1]);
  for (const sx of [-1, 1]) {
    m.carve(sx > 0 ? half - 1 : -half, canalZ - cw, sx > 0 ? half : -half + 1, canalZ + cw, -0.4);
    m.B(sx * half, canalZ - cw - 1, sx * (half + 40), canalZ - cw, -4, 0.2, 'concrete', 0x55585e, { outside: 1 });
    m.B(sx * half, canalZ + cw, sx * (half + 40), canalZ + cw + 1, -4, 0.2, 'concrete', 0x55585e, { outside: 1 });
    m.B(sx * half, canalZ - cw - 1, sx * (half + 34), canalZ + cw + 1, -0.4, 0.2, 'concrete', 0x2e3136, { outside: 1 });
    for (let a = 2; a < 34; a += 4) m.B(sx * (half + a), canalZ - 0.35, sx * (half + a + 0.9), canalZ + 0.35, -0.52, -0.42, 'neon', 0xffb860, { noCollide: true, outside: 1 });
  }
  const spawns = cornerSpawns(half);
  m.Q(b => bunker(b, half, T.wall[0], T.wall[1]));
  const map = {
    id: T.id, name: T.name, desc: T.desc, seed, size, floorY: -4, boxes: m.boxes, spawns, pickups,
    water: [{ minX: -half - 40, maxX: half + 40, minZ: canalZ - cw, maxZ: canalZ + cw, y: -3.2, entry: true,
      routes: [[[-half - 34, canalZ + 0.4], [-half + 70, canalZ + 0.4]], [[half + 34, canalZ - 0.4], [half - 70, canalZ - 0.4]]] }],
    theme: { ...T.theme }, layout: m.layout, roads: { cols: roadCols, canalZ },
  };
  // vehicle tunnels where the outermost streets meet the north/south walls (zone order NW, SE, NE, SW)
  const W = roadCols[0], E = roadCols[roadCols.length - 1];
  addTunnels(map, [
    { axis: 'z', ox: W, oz: -(half - 1), inX: 0, inZ: 1 }, { axis: 'z', ox: E, oz: half - 1, inX: 0, inZ: -1 },
    { axis: 'z', ox: E, oz: -(half - 1), inX: 0, inZ: 1 }, { axis: 'z', ox: W, oz: half - 1, inX: 0, inZ: -1 },
  ]);
  // street cover (not on the vehicle lanes or the canal)
  const k0 = blockKit({ B: (...a) => map.boxes.push(boxOf(...a)), S: () => {} }, 0, 0, 0, holes, pickups);
  const lanes = new Set([W, E]);
  for (const x of roadCols) for (let j = 0; j < n; j++) {
    if (lanes.has(x) || !r.chance(0.55)) continue;
    const z = centre(j) + r.range(-12, 12);
    if (Math.abs(z - canalZ) < cw + 3) continue;
    T.cover(k0, r, x + r.pick([-3, 3]), z, 'z');
  }
  for (const z of roadCols) for (let i = 0; i < n; i++) {
    if (Math.abs(z - canalZ) < 1 || !r.chance(0.55)) continue;
    const x = centre(i) + r.range(-12, 12);
    if ([...lanes].some(l => Math.abs(l - x) < 8)) continue;
    T.cover(k0, r, x, z + r.pick([-3, 3]), 'x');
  }
  addDecor(map, r);
  addPickups(map, r);
  return map;
}

function boxOf(x0, z0, x1, z1, y0, y1, mat, tint, extra) {
  return { minX: Math.min(x0, x1), maxX: Math.max(x0, x1), minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1), minY: Math.min(y0, y1), maxY: Math.max(y0, y1), mat, tint, ...(extra || {}) };
}
