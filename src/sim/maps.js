// Map definitions. Everything is axis-aligned boxes so collision, raycasts and nav stay simple.
// Spawns: 4 corner zones. In 2-team games team 0 = west corners, team 1 = east corners.

function builder(size, floorY = 0) {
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

function cornerSpawns(half, inset = 10) {
  const c = half - inset;
  const zone = (sx, sz) => [
    { x: sx * c, z: sz * c }, { x: sx * (c - 5), z: sz * c }, { x: sx * c, z: sz * (c - 5) },
    { x: sx * (c - 4), z: sz * (c - 4) }, { x: sx * (c - 8), z: sz * (c - 2) }, { x: sx * (c - 2), z: sz * (c - 8) },
  ];
  // team zones: 0 NW, 1 SE, 2 NE, 3 SW
  return [zone(-1, -1), zone(1, 1), zone(1, -1), zone(-1, 1)];
}

// Spawn bunker: two L walls with gaps around a corner zone.
function bunker(b, half, mat, tint) {
  const c = half - 1;
  // flank walls only; the diagonal toward the map centre stays open
  b(c - 15, c - 22, c - 6, c - 21, 0, 3, mat, tint);
  b(c - 22, c - 15, c - 21, c - 6, 0, 3, mat, tint);
}

// ------------------------------------------------------------------ FOUNDRY
function foundry() {
  const size = 140;
  const m = builder(size, -4);
  const { B, S, Q, half } = m;
  const pits = [[-20, -48, 20, -34], [-20, 34, 20, 48], [-70, -6, -34, 6], [34, -6, 70, 6]];
  m.ground(pits, 'concrete');
  m.walls(12, 'concrete', 0x9aa0a6);
  // canal arches through the outer walls + the channel outside the arena (boats come in from out there)
  for (const sx of [-1, 1]) {
    m.carve(sx > 0 ? 68 : -70, -6, sx > 0 ? 70 : -68, 6, 2.5);
    B(sx * 70, -7, sx * 110, -6, -4, 0.2, 'concrete', 0x8a8f96, { outside: 1 });
    B(sx * 70, 6, sx * 110, 7, -4, 0.2, 'concrete', 0x8a8f96, { outside: 1 });
    B(sx * 70, -7, sx * 104, 7, 2.5, 3.4, 'concrete', 0x2e3136, { outside: 1 });   // canal tunnel roof
    for (let a = 72; a < 104; a += 4) B(sx * a, -0.35, sx * (a + 0.9), 0.35, 2.38, 2.48, 'neon', 0xffb860, { noCollide: true, outside: 1 });
  }

  // pits: stairs down at both ends + crates for cover
  for (const sz of [-1, 1]) {
    S(-20, sz * 35, -12, sz * 38, '-x', -4, 0, 'metal');
    S(12, sz * 44, 20, sz * 47, '+x', -4, 0, 'metal');
    B(-4, sz * 40, -2.5, sz * 41.5, -4, -2.5, 'crate');
    B(4, sz * 38, 5.5, sz * 39.5, -4, -2.5, 'crate');
    B(4, sz * 38, 5.5, sz * 39.5, -2.5, -1, 'crate');
    B(-9, sz * 45, -7, sz * 47, -4, -2.6, 'crate');
  }
  for (const sx of [-1, 1]) {
    S(sx * 35, -6, sx * 38, 2, sx > 0 ? '-z' : '-z', -4, 0, 'metal');
    B(sx * 41, -1, sx * 42.5, 0.5, -4, -2.5, 'crate');
    B(sx * 44, 3, sx * 46, 5, -4, -2.6, 'crate');
  }

  // central tower (y=5) + upper nest (y=9)
  B(-10, -10, 10, 10, 4.4, 5, 'metal', 0x7d8590);
  for (const [x, z] of [[-10, -10], [8, -10], [-10, 8], [8, 8]]) B(x, z, x + 2, z + 2, -4 + 4, 4.4, 'concrete');
  S(10, -2, 20, 2, '-x', 0, 5, 'metal');
  S(-20, -2, -10, 2, '+x', 0, 5, 'metal');
  // rails on tower edges with gaps for stairs/bridges
  for (const sz of [-1, 1]) { B(-10, sz * 10, -3, sz * 9.6, 5, 6.1, 'metal', 0x5b6570); B(3, sz * 10, 10, sz * 9.6, 5, 6.1, 'metal', 0x5b6570); }
  for (const sx of [-1, 1]) { B(sx * 10, -10, sx * 9.6, -3, 5, 6.1, 'metal', 0x5b6570); B(sx * 10, 3, sx * 9.6, 10, 5, 6.1, 'metal', 0x5b6570); }
  B(-4, 0, 4, 8, 8.5, 9, 'metal', 0x6d7680);
  for (const [x, z] of [[-4, 0], [3.4, 0], [-4, 7.4], [3.4, 7.4]]) B(x, z, x + 0.6, z + 0.6, 5, 8.5, 'metal', 0x444c55);
  S(-1, -8, 1, 0, '+z', 5, 9, 'metal');
  B(-4, 7.6, 4, 8, 9, 10, 'metal', 0x5b6570);
  B(-4, 0, -3.6, 8, 9, 10, 'metal', 0x5b6570);
  B(3.6, 0, 4, 8, 9, 10, 'metal', 0x5b6570);
  // cover under tower
  B(-5, -6, -2, -4.5, 0, 1.3, 'concrete', 0xb0b4b8);
  B(2, 4.5, 5, 6, 0, 1.3, 'concrete', 0xb0b4b8);
  B(-1, -1, 1, 1, 0, 2.2, 'crate');

  // bridges north/south from tower to crane decks above the pits
  for (const sz of [-1, 1]) {
    B(-2, sz * 10, 2, sz * 30, 4.4, 5, 'metal', 0x7d8590);
    B(-8, sz * 30, 8, sz * 44, 4.4, 5, 'metal', 0x7d8590);
    for (const [x, z] of [[-8, 30], [6, 30], [-8, 42], [6, 42]]) B(x, sz * z, x + 2, sz * (z + 2), -4, 4.4, 'concrete');
    S(8, sz * 30, 18, sz * 32, '-x', 0, 5, 'metal');
    B(-8, sz * 44, 8, sz * 43.6, 5, 6.1, 'metal', 0x5b6570);
    B(-6, sz * 36, -3, sz * 37.5, 5, 6.3, 'crate');
  }

  // containers, mirrored per quadrant
  const tints = [0xb5452f, 0x2f6db5, 0x3f8f4a, 0xd0812a, 0x8a3fb5];
  Q((b, s, sx, sz) => {
    const t = tints[(sx + 1 + (sz + 1) * 2) % tints.length];
    b(24, 14, 36, 16.5, 0, 2.5, 'container', t);
    b(24, 20, 26.5, 32, 0, 2.5, 'container', tints[(sx + sz + 4) % 5]);
    b(40, 18, 52, 20.5, 0, 2.5, 'container', 0x2f6db5);
    b(40, 18, 46, 20.5, 2.5, 5, 'container', 0xb5452f);
    s(52, 18, 57, 20.5, '-x', 0, 2.5, 'metal');
    b(44, 30, 46.5, 42, 0, 2.5, 'container', 0x3f8f4a);
    b(30, 50, 42, 52.5, 0, 2.5, 'container', 0xd0812a);
    b(56, 28, 58.5, 40, 0, 2.5, 'container', t);
    // crates & barriers
    b(30, 26, 31.5, 27.5, 0, 1.5, 'crate');
    b(31.5, 26, 33, 27.5, 0, 1.5, 'crate');
    b(30, 26, 31.5, 27.5, 1.5, 3, 'crate');
    b(14, 24, 17, 24.8, 0, 1.1, 'concrete', 0xc9c2a8);
    b(20, 40, 23, 40.8, 0, 1.1, 'concrete', 0xc9c2a8);
    b(52, 8, 52.8, 11, 0, 1.1, 'concrete', 0xc9c2a8);
    b(60, 12, 61.5, 13.5, 0, 1.5, 'crate');
    b(12, 56, 13.5, 57.5, 0, 1.5, 'crate');
    // wall-side catwalk with stairs (east/west walls)
    b(64, 14, 69, 30, 3.4, 4, 'metal', 0x6d7680);
    s(64, 30, 69, 38, '-z', 0, 4, 'metal');
    b(64, 14, 64.4, 30, 4, 5, 'metal', 0x5b6570);
    b(64.5, 14, 66, 15, 0, 3.4, 'concrete');
  });
  Q((b) => bunker(b, half, 'concrete', 0xa8adb3));

  return {
    id: 'foundry', name: 'Foundry', desc: 'Industrial yard: container maze, central tower with sniper nest, loading pits.',
    size, floorY: -4, boxes: m.boxes, spawns: cornerSpawns(half),
    water: [
      { minX: -20, maxX: 20, minZ: 34, maxZ: 48, y: -3.2, routes: [[[-11, 36.5], [14, 36.5]]] },
      { minX: -20, maxX: 20, minZ: -48, maxZ: -34, y: -3.2, routes: [[[-11, -36.5], [14, -36.5]]] },
      // canals from outside the arena, through the wall arches, into the side pits near the middle
      { minX: 34, maxX: 110, minZ: -6, maxZ: 6, y: -3.2, routes: [[[104, -3.2], [40.5, -3.2]]], entry: true },
      { minX: -110, maxX: -34, minZ: -6, maxZ: 6, y: -3.2, routes: [[[-104, 3.2], [-40.5, 3.2]]], entry: true },
    ],
    pickups: [
      { kind: 'weapon', w: 'sniper', x: 0, z: 4 , y: 9 },
      { kind: 'weapon', w: 'shotgun', x: 0, z: -40, y: -4 },
      { kind: 'weapon', w: 'shotgun', x: 0, z: 40, y: -4 },
      { kind: 'weapon', w: 'smg', x: -41, z: 0, y: -4 },
      { kind: 'weapon', w: 'smg', x: 41, z: 0, y: -4 },
      { kind: 'weapon', w: 'sniper', x: 66.5, z: 22 },
      { kind: 'weapon', w: 'sniper', x: -66.5, z: -22 },
      { kind: 'health', x: 6, z: -6, y: 5 }, { kind: 'health', x: 30, z: 30 }, { kind: 'health', x: -30, z: -30 },
      { kind: 'health', x: 30, z: -30 }, { kind: 'health', x: -30, z: 30 }, { kind: 'health', x: 0, z: 37 }, { kind: 'health', x: 0, z: -37 },
    ],
    theme: {
      skyTop: 0x5f7fa6, skyBottom: 0xcfd8e0, fog: 0xbfc8d0, fogNear: 50, fogFar: 260,
      sun: 0xfff1dc, sunInt: 2.4, sunDir: [0.5, 0.9, 0.3], hemiSky: 0xbcd3ec, hemiGround: 0x6b6256, hemiInt: 1.1,
      floorMat: 'concrete', floorTint: 0x8c9096,
    },
  };
}

// ------------------------------------------------------------------ CANYON RUINS
function canyon() {
  const size = 150;
  const m = builder(size, -3);
  const { B, S, Q, half } = m;
  m.ground([[-14, -14, 14, 14], [20, 20, 75, 26]], 'sand');
  m.walls(14, 'rock', 0xa0704a);
  // sunken plaza stairs on 4 sides
  S(-3, -14, 3, -8, '-z', -3, 0, 'sandstone'); S(-3, 8, 3, 14, '+z', -3, 0, 'sandstone');
  S(-14, -3, -8, 3, '-x', -3, 0, 'sandstone'); S(8, -3, 14, 3, '+x', -3, 0, 'sandstone');
  B(-1.5, -1.5, 1.5, 1.5, -3, 4, 'sandstone', 0xd8b98a); // obelisk
  Q((b) => {
    b(5, 5, 8, 6, -3, -1.8, 'sandstone', 0xc9a77a);
    b(8, 4, 9, 8, -3, -1.8, 'sandstone', 0xc9a77a);
    b(11.5, 6, 12.5, 7, -3, 1, 'sandstone'); // broken columns in pit edge
  });
  // pillars ring around plaza
  Q((b) => {
    b(16, 16, 17.5, 17.5, 0, 5, 'sandstone', 0xe0c497);
    b(16, 6, 17.5, 7.5, 0, 3, 'sandstone', 0xe0c497);
    b(6, 16, 7.5, 17.5, 0, 2, 'sandstone', 0xe0c497);
  });

  // Mesas at mid-edges (height 4) with stairs + ruins on top
  const mesa = (rot) => {
    // defined for the north mesa (z negative), rotated for others
    const r = (x, z) => rot === 0 ? [x, z] : rot === 1 ? [-z, x] : rot === 2 ? [-x, -z] : [z, -x];
    const box = (x0, z0, x1, z1, y0, y1, mat, tint) => { const a = r(x0, z0), c = r(x1, z1); B(a[0], a[1], c[0], c[1], y0, y1, mat, tint); };
    const dirs = ['+z', '-x', '-z', '+x'];
    const st = (x0, z0, x1, z1, y0, y1, mat) => { const a = r(x0, z0), c = r(x1, z1); S(a[0], a[1], c[0], c[1], dirs[rot], y0, y1, mat); };
    box(-14, -62, 14, -40, 0, 4, 'rock', 0xb07a50);
    // stairs facing the center: ascend toward -z (i.e., toward mesa) => in local frame '-z'
    const a = r(-2, -40), c = r(2, -32);
    S(a[0], a[1], c[0], c[1], ['-z', '+x', '+z', '-x'][rot], 0, 4, 'sandstone');
    const a2 = r(-24, -50), c2 = r(-14, -47);
    S(a2[0], a2[1], c2[0], c2[1], ['+x', '+z', '-x', '-z'][rot], 0, 4, 'sandstone');
    // ruins on top
    box(-10, -58, -2, -57, 4, 7, 'sandstone', 0xd8b98a);
    box(2, -58, 10, -57, 4, 6, 'sandstone', 0xd8b98a);
    box(-10, -57, -9, -50, 4, 7, 'sandstone', 0xd8b98a);
    box(9, -57, 10, -52, 4, 5.5, 'sandstone', 0xd8b98a);
    box(-4, -46, 4, -45, 4, 5.2, 'sandstone', 0xd8b98a);
    box(-1, -53, 1, -51, 4, 5.5, 'crate');
    void st;
  };
  for (let rot = 0; rot < 4; rot++) mesa(rot);

  // quadrant temples: 2-level ruin with roof at 5 and stairs
  Q((b, s) => {
    b(28, 28, 44, 29, 0, 5, 'sandstone', 0xcfae80);
    b(28, 43, 36, 44, 0, 5, 'sandstone', 0xcfae80);
    b(40, 43, 44, 44, 0, 5, 'sandstone', 0xcfae80);
    b(28, 29, 29, 34, 0, 5, 'sandstone', 0xcfae80);
    b(28, 38, 29, 43, 0, 5, 'sandstone', 0xcfae80);
    b(43, 29, 44, 43, 0, 5, 'sandstone', 0xcfae80);
    b(28, 28, 44, 36, 4.5, 5, 'sandstone', 0xbf9d70); // half roof
    b(36, 36, 44, 44, 4.5, 5, 'sandstone', 0xbf9d70);
    b(28, 28, 44, 28.4, 5, 6, 'sandstone', 0xcfae80);
    b(32, 31, 34, 33, 0, 1.4, 'crate');
    b(38, 39, 40, 41, 0, 1.2, 'sandstone');
    // outside stairs to roof
    s(44, 30, 53, 33, '-x', 0, 4.5, 'sandstone');
    // boulders and broken walls
    b(22, 52, 26, 56, 0, 2.2, 'rock', 0xa36d45);
    b(54, 22, 57, 26, 0, 1.6, 'rock', 0xa36d45);
    b(50, 50, 52, 52, 0, 3.5, 'rock', 0x99643e);
    b(20, 36, 21, 42, 0, 1.6, 'sandstone', 0xd8b98a);
    b(36, 20, 42, 21, 0, 1.6, 'sandstone', 0xd8b98a);
    b(60, 40, 62, 42, 0, 1.4, 'crate');
    b(40, 60, 42, 62, 0, 1.4, 'crate');
    b(24, 6, 26, 8, 0, 2, 'rock', 0xa36d45);
    b(6, 26, 8, 28, 0, 2, 'rock', 0xa36d45);
  });
  Q((b) => bunker(b, half, 'sandstone', 0xcaa577));
  // river: flows in through an arch in the east wall, runs west between the plaza and the SE temple; stairs at its end.
  m.carve(18, 19, 75, 27, 30);                                   // clear the river bed (a boulder + a low ruin wall)
  m.carve(73.5, 20, 75, 26, 1.2);                                // arch through the outer wall
  S(20, 20, 26, 26, '-x', -3, 0, 'sandstone');                   // climb out at the west end
  B(75, 19, 110, 20, -3, 0.2, 'rock', 0x8a6040, { outside: 1 }); // channel + tunnel outside the arena
  B(75, 26, 110, 27, -3, 0.2, 'rock', 0x8a6040, { outside: 1 });
  B(75, 19, 104, 27, 1.2, 2.0, 'rock', 0x5a4030, { outside: 1 });
  for (let a = 77; a < 104; a += 4) B(a, 22.65, a + 0.9, 23.35, 1.08, 1.18, 'neon', 0xffb860, { noCollide: true, outside: 1 });

  return {
    id: 'canyon', name: 'Canyon Ruins', desc: 'Desert ruins: four mesas, temple rooftops, a sunken plaza and a river.',
    size, floorY: -3, boxes: m.boxes, spawns: cornerSpawns(half),
    water: [{ minX: 20, maxX: 110, minZ: 20, maxZ: 26, y: -2.3, routes: [[[104, 23], [29, 23]]], entry: true }],
    pickups: [
      { kind: 'weapon', w: 'shotgun', x: 0, z: 6, y: -3 },
      { kind: 'weapon', w: 'sniper', x: 0, z: -54 }, { kind: 'weapon', w: 'sniper', x: 0, z: 54 },
      { kind: 'weapon', w: 'smg', x: 54, z: 0 }, { kind: 'weapon', w: 'smg', x: -54, z: 0 },
      { kind: 'weapon', w: 'shotgun', x: 36, z: 40 }, { kind: 'weapon', w: 'shotgun', x: -36, z: -40 },
      { kind: 'health', x: 0, z: -8, y: -3 }, { kind: 'health', x: 36, z: -36 }, { kind: 'health', x: -36, z: 36 },
      { kind: 'health', x: 22, z: 0 }, { kind: 'health', x: -22, z: 0 },
    ],
    theme: {
      skyTop: 0x3d6ea8, skyBottom: 0xf2c08a, fog: 0xe8c69a, fogNear: 60, fogFar: 300,
      sun: 0xffd7a0, sunInt: 2.8, sunDir: [-0.6, 0.7, 0.4], hemiSky: 0xf5d7b0, hemiGround: 0x8a5a3a, hemiInt: 1.0,
      floorMat: 'sand', floorTint: 0xd9b27c,
    },
  };
}

// ------------------------------------------------------------------ NEON DISTRICT
function neon() {
  const size = 140;
  const m = builder(size, -4);
  const { B, S, Q, half } = m;
  m.ground([[-70, -3, 70, 3], [-50, 3, -46, 11], [46, -11, 50, -3]], 'asphalt');
  m.walls(14, 'brick', 0x9a8a92);
  // subway canal: runs out under both outer walls (boats come in from outside); side stairs in notches
  for (const sx of [-1, 1]) {
    m.carve(sx > 0 ? 68 : -70, -3, sx > 0 ? 70 : -68, 3, -0.4);
    B(sx * 70, -4, sx * 110, -3, -4, 0.2, 'concrete', 0x55585e, { outside: 1 });
    B(sx * 70, 3, sx * 110, 4, -4, 0.2, 'concrete', 0x55585e, { outside: 1 });
    B(sx * 70, -4, sx * 104, 4, -0.4, 0.2, 'concrete', 0x2e3136, { outside: 1 });   // canal runs in a tunnel under the street
    for (let a = 72; a < 104; a += 4) B(sx * a, -0.35, sx * (a + 0.9), 0.35, -0.52, -0.42, 'neon', 0xffb860, { noCollide: true, outside: 1 });
  }
  S(-50, 3, -46, 11, '+z', -4, 0, 'concrete');
  S(46, -11, 50, -3, '-z', -4, 0, 'concrete');
  B(-20, -3, 20, 3, -0.4, 0, 'concrete', 0x55585e);
  B(-30, -3, -29, -2, -4, -2.5, 'crate'); B(28, 1.5, 29.5, 3, -4, -2.5, 'crate');
  B(10, -2.6, 11, -1.6, -4, -2.2, 'metal', 0x335577);
  // neon strip lights in tunnel
  B(-20, -3, 20, -2.9, -1.2, -1.0, 'neon', 0x00e5ff, { noCollide: true });
  B(-20, 2.9, 20, 3, -1.2, -1.0, 'neon', 0xff2bd6, { noCollide: true });

  const neonTints = [0xff2bd6, 0x00e5ff, 0xfff04a, 0x7cff4a];
  Q((b, s, sx, sz) => {
    const nt = neonTints[(sx > 0 ? 1 : 0) + (sz > 0 ? 2 : 0)];
    // main building (roof y=8) with exterior stairs
    b(20, 18, 38, 36, 0, 8, 'brick', 0xc8a8a0);
    b(20, 18, 27, 18.6, 8, 9, 'concrete', 0x4c4f55);
    b(31, 18, 38, 18.6, 8, 9, 'concrete', 0x4c4f55);
    b(20, 35.4, 30, 36, 8, 9, 'concrete', 0x4c4f55);
    b(37.4, 24, 38, 36, 8, 9, 'concrete', 0x4c4f55);
    s(38, 20, 54, 23, '-x', 0, 8, 'metal');
    b(24, 24, 27, 27, 8, 9.6, 'metal', 0x8a8f96); // AC units on roof
    b(31, 28, 33, 32, 8, 9.2, 'metal', 0x8a8f96);
    b(20, 20, 20.15, 34, 2.5, 3, 'neon', nt, { noCollide: true });
    b(20, 17.85, 38, 18, 6, 6.4, 'neon', nt, { noCollide: true });
    // small shop with flat roof reachable from crates
    b(46, 34, 56, 44, 0, 3.5, 'plaster', 0x5b6b7a);
    b(46, 33.8, 56, 34, 3, 3.3, 'neon', neonTints[(sx > 0 ? 2 : 3)], { noCollide: true });
    b(44, 32, 46, 34, 0, 1.2, 'crate');
    b(46, 32, 48, 34, 0, 2.4, 'crate');
    // cars on the streets
    b(8, 10, 12.2, 11.9, 0.3, 1.3, 'metal', [0xc0392b, 0x2980b9, 0xe6e6e6, 0x27ae60][(sx > 0 ? 1 : 0) + (sz > 0 ? 2 : 0)]);
    b(9, 10.1, 11.2, 11.8, 1.3, 2, 'metal', 0x222831);
    b(12, 44, 13.9, 48.2, 0.3, 1.3, 'metal', 0x8e44ad);
    b(12.1, 45, 13.8, 47.2, 1.3, 2, 'metal', 0x222831);
    // dumpsters, barriers, bus stop
    b(40, 8, 43, 9.6, 0, 1.4, 'metal', 0x2d6a4f);
    b(26, 8, 29, 8.8, 0, 1.1, 'concrete', 0xb8b2a0);
    b(58, 12, 60, 14, 0, 1.4, 'crate');
    b(60, 50, 62, 52, 0, 1.4, 'crate');
    b(4, 26, 4.8, 30, 0, 1.1, 'concrete', 0xb8b2a0);
    b(4, 54, 5, 60, 0, 2.6, 'plaster', 0x44505e);
    b(4, 54, 7, 60, 2.6, 2.9, 'plaster', 0x44505e);
  });
  // rooftop bridges crossing the main street over the trench (x = +-29)
  for (const sx of [-1, 1]) {
    B(sx * 27, -18, sx * 31, 18, 7.5, 8, 'metal', 0x5d6670);
    B(sx * 27, -18, sx * 27.3, 18, 8, 9, 'metal', 0x3d4650);
    B(sx * 31, -18, sx * 30.7, 18, 8, 9, 'metal', 0x3d4650);
    B(sx * 27.3, -18, sx * 30.7, 18, 7.45, 7.5, 'neon', 0x00e5ff, { noCollide: true });
  }
  // central kiosk & plaza above the tunnel
  B(-3, -10, 3, -6, 0, 2.8, 'plaster', 0x7a4f6b); B(-3, 6, 3, 10, 0, 2.8, 'plaster', 0x7a4f6b);
  B(-3, -10.15, 3, -10, 2, 2.4, 'neon', 0xfff04a, { noCollide: true });
  B(-3, 10, 3, 10.15, 2, 2.4, 'neon', 0xfff04a, { noCollide: true });
  Q((b) => bunker(b, half, 'brick', 0xb09098));

  return {
    id: 'neon', name: 'Neon District', desc: 'Night city: rooftops, sky bridges and a flooded subway tunnel under the main street.',
    size, floorY: -4, boxes: m.boxes, spawns: cornerSpawns(half),
    water: [{ minX: -110, maxX: 110, minZ: -3, maxZ: 3, y: -3.3, routes: [[[-104, 0.4], [-8, 0.4]], [[104, 0], [13, 0]]], entry: true }],
    pickups: [
      { kind: 'weapon', w: 'shotgun', x: 0, z: 0, y: -4 },
      { kind: 'weapon', w: 'sniper', x: 29, z: 0, y: 8 }, { kind: 'weapon', w: 'sniper', x: -29, z: 0, y: 8 },
      { kind: 'weapon', w: 'smg', x: 50, z: 28 }, { kind: 'weapon', w: 'smg', x: -50, z: -28 },
      { kind: 'weapon', w: 'shotgun', x: 51, z: 39 }, { kind: 'weapon', w: 'shotgun', x: -51, z: -39 },
      { kind: 'health', x: -35, z: 0, y: -4 }, { kind: 'health', x: 35, z: 0, y: -4 },
      { kind: 'health', x: 29, z: 30 }, { kind: 'health', x: -29, z: -30 }, { kind: 'health', x: 0, z: 14 }, { kind: 'health', x: 0, z: -14 },
    ],
    theme: {
      skyTop: 0x05060f, skyBottom: 0x2a1840, fog: 0x1a1430, fogNear: 30, fogFar: 200,
      sun: 0xa8bcff, sunInt: 1.8, sunDir: [0.4, 0.8, -0.5], hemiSky: 0x8c7cf0, hemiGround: 0x3a2c48, hemiInt: 2.2,
      floorMat: 'asphalt', floorTint: 0x5a5a66, night: true,
    },
  };
}

// Battlefield decor: burnt-out tanks, crashed helicopters, fires. Wrecks get an invisible collision box
// (cover + bot navigation). Candidates that overlap structures, pits or spawn zones are skipped.
const DECOR = {
  foundry: [['tank', -22, -6, 0.3], ['tank', 24, 4, 2.6], ['heli', -44, 30, 1.2], ['heli', 45, -28, -0.6], ['tank', -50, 8, 1.6], ['fire', 10, -20], ['fire', -8, 22], ['fire', 52, 48]],
  canyon: [['tank', -24, 20, 0.8], ['tank', 26, -18, -2.2], ['heli', 0, 30, 0.4], ['heli', -30, -12, 2.0], ['heli', 32, 8, -1.2], ['fire', 20, 22], ['fire', -18, -26], ['fire', 48, -48]],
  neon: [['tank', -12, 44, 1.4], ['tank', 14, -46, 0.2], ['heli', -38, 12, 2.4], ['heli', 52, 6, 0.9], ['fire', 0, 20], ['fire', -20, -12], ['fire', 22, 12]],
};
function addDecor(m) {
  m.decor = [];
  const overlaps = (a) => m.boxes.some(b => !b.ground && a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ && b.maxY > 0.01 && b.minY < 2.5);
  const hasGround = (x, z) => m.floorY >= 0 || m.boxes.some(b => b.ground && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
  // hand-picked spots first, then a seeded search for open ground until each map has enough wrecks/fires
  let seed = [...m.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const want = { tank: 4, heli: 3, fire: 6 }, have = { tank: 0, heli: 0, fire: 0 };
  const half = m.size / 2 - 10;
  const cands = [...(DECOR[m.id] || [])];
  for (let i = 0; i < 600; i++) { const kind = ['tank', 'heli', 'fire'][i % 3]; cands.push([kind, (rnd() * 2 - 1) * half, (rnd() * 2 - 1) * half, rnd() * Math.PI * 2]); }
  for (const [kind, x, z, yaw = 0] of cands) {
    if (have[kind] >= want[kind]) continue;
    if (!hasGround(x, z) || m.spawns.flat().some(s => Math.hypot(s.x - x, s.z - z) < 10)) continue;
    // axis-aligned collision footprint (wrecks are rotated to the nearest quarter turn for collision)
    const q = Math.round(yaw / (Math.PI / 2)) & 1;
    const [w, d, h] = kind === 'tank' ? [3.4, 6.4, 2.3] : kind === 'heli' ? [3.2, 8.5, 2.8] : [1.6, 1.6, 0.6];
    const hw = (q ? d : w) / 2, hd = (q ? w : d) / 2;
    const box = { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: 0, maxY: h, mat: 'concrete', hidden: true, decor: kind };
    if (overlaps({ ...box, minX: box.minX - 1, maxX: box.maxX + 1, minZ: box.minZ - 1, maxZ: box.maxZ + 1 })) continue;
    if (m.decor.some(d => Math.hypot(d.x - x, d.z - z) < 14)) continue;
    have[kind]++;
    if (kind !== 'fire') m.boxes.push(box);
    m.decor.push({ kind, x, z, yaw: q ? Math.PI / 2 + (yaw - Math.round(yaw / (Math.PI / 2)) * Math.PI / 2) * 0.3 : (yaw - Math.round(yaw / (Math.PI / 2)) * Math.PI / 2) * 0.3 + (Math.round(yaw / Math.PI) & 1) * Math.PI });
  }
  return m;
}

// Maps are authored at 1x and scaled up horizontally (heights unchanged, so stairs/jumps/cover still work).
// Bigger arenas give room for vehicles and helicopter drops.
export const MAP_SCALE = 2;
function scaleMap(m, k = MAP_SCALE) {
  const sx = v => +(v * k).toFixed(3);
  m.size = m.size * k;
  m.boxes = m.boxes.map(b => ({ ...b, minX: sx(b.minX), maxX: sx(b.maxX), minZ: sx(b.minZ), maxZ: sx(b.maxZ) }));
  m.spawns = m.spawns.map(zone => zone.map(s => ({ ...s, x: sx(s.x), z: sx(s.z) })));
  m.pickups = m.pickups.map(p => ({ ...p, x: sx(p.x), z: sx(p.z) }));
  if (m.tunnels) m.tunnels = m.tunnels.map(t => ({ ...t, start: t.start.map(sx), mouth: t.mouth.map(sx), inside: t.inside.map(sx), clear: t.clear * k }));
  if (m.decor) m.decor = m.decor.map(d => ({ ...d, x: sx(d.x), z: sx(d.z), s: k }));
  if (m.water) m.water = m.water.map(w => ({ ...w, minX: sx(w.minX), maxX: sx(w.maxX), minZ: sx(w.minZ), maxZ: sx(w.maxZ), routes: w.routes.map(r => r.map(([x, z]) => [sx(x), sx(z)])) }));
  m.theme = { ...m.theme, fogNear: m.theme.fogNear * k, fogFar: m.theme.fogFar * k };
  return m;
}

function addTunnels(m) {
  const half = m.size / 2;
  const solid = m.boxes.filter(b => !b.ground && !b.outside && b.maxY > 0.05 && b.minY < 2.5);
  const hasGround = (x, z) => m.floorY >= 0 || m.boxes.some(b => b.ground && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
  const blocked = (x, z, r) => !hasGround(x, z) || solid.some(b => x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ);
  m.tunnels = [];
  const corners = [[-1, -1], [1, 1], [1, -1], [-1, 1]];    // zone order: NW, SE, NE, SW
  for (const [sx, sz] of corners) {
    let best = null;
    for (const axis of ['x', 'z']) for (let t = 14; t <= half - 10; t += 2) {
      // opening on the x-wall (x = sx*half) at z = sz*t, or on the z-wall at x = sx*t
      const ox = axis === 'x' ? sx * (half - 1) : sx * t, oz = axis === 'x' ? sz * t : sz * (half - 1);
      const inX = axis === 'x' ? -sx : 0, inZ = axis === 'x' ? 0 : -sz;          // inward wall normal
      const sx0 = ox + inX * 4.5, sz0 = oz + inZ * 4.5;                           // just inside
      const len = Math.hypot(sx0, sz0), dx = -sx0 / len, dz = -sz0 / len;          // straight lane to the middle
      if (blocked(sx0, sz0, 2.4)) continue;
      let clear = 0;
      for (let s = 0; s < len - 6; s += 1.5) { if (blocked(sx0 + dx * s, sz0 + dz * s, 1.8)) break; clear = s; }
      const score = clear - Math.abs(t - half * 0.55) * 0.15;
      if (!best || score > best.score) best = { score, clear, axis, ox, oz, inX, inZ, dx, dz, sx0, sz0 };
    }
    const tb = best;
    // cut the opening (6 wide, 4.5 tall) and build a real tunnel outside the wall: dark concrete, full roof,
    // a road, and a row of warm ceiling lamps (lamps/road don't collide). Built in "along/across" coordinates.
    const w = 3, H = 4.5, L = 40;
    const box = (a0, a1, c0, c1, y0, y1, mat, tint, extra) => {     // a = along the tunnel (outward), c = across
      const ax = tb.axis === 'x' ? sx : sz, base = tb.axis === 'x' ? half : half;
      const A0 = ax * (base + a0), A1 = ax * (base + a1), C0 = (tb.axis === 'x' ? tb.oz : tb.ox) + c0, C1 = (tb.axis === 'x' ? tb.oz : tb.ox) + c1;
      const b = tb.axis === 'x'
        ? { minX: Math.min(A0, A1), maxX: Math.max(A0, A1), minZ: C0, maxZ: C1 }
        : { minZ: Math.min(A0, A1), maxZ: Math.max(A0, A1), minX: C0, maxX: C1 };
      m.boxes.push({ ...b, minY: y0, maxY: y1, mat, tint, outside: 1, ...(extra || {}) });
    };
    if (tb.axis === 'x') carveBoxes(m, sx > 0 ? half - 1.5 : -half, tb.oz - w, sx > 0 ? half : -half + 1.5, tb.oz + w, H);
    else carveBoxes(m, tb.ox - w, sz > 0 ? half - 1.5 : -half, tb.ox + w, sz > 0 ? half : -half + 1.5, H);
    box(0, L, -w - 0.8, -w, 0, H, 'concrete', 0x3c4046);                 // tunnel walls
    box(0, L, w, w + 0.8, 0, H, 'concrete', 0x3c4046);
    box(0, L - 6, -w - 0.8, w + 0.8, H, H + 0.9, 'concrete', 0x2e3136);  // roof (open for the last few metres)
    box(0, L + 12, -w, w, -0.3, 0.02, 'asphalt', 0x2a2a30, { noCollide: true });   // road
    for (let a = 2; a < L - 6; a += 4) box(a, a + 0.9, -0.35, 0.35, H - 0.12, H - 0.02, 'neon', 0xffb860, { noCollide: true, lamp: 1 });  // ceiling lamps
    box(-0.2, 0, -w - 0.8, w + 0.8, H, H + 0.25, 'neon', 0xff7a30, { noCollide: true });   // lit edge over the mouth
    // route: far outside -> through the opening -> a short way inside (then the player drives the straight lane)
    const outX = -tb.inX, outZ = -tb.inZ;
    m.tunnels.push({
      start: [tb.ox + outX * (L + 8), tb.oz + outZ * (L + 8)], mouth: [tb.ox, tb.oz], inside: [tb.sx0 + tb.dx * 10, tb.sz0 + tb.dz * 10],
      dir: [tb.dx, tb.dz], clear: Math.round(tb.clear),
    });
  }
  return m;
}
function carveBoxes(m, x0, z0, x1, z1, yMax) {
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

function addPickups(m) {
  let seed = [...m.id].reduce((a, c) => a * 37 + c.charCodeAt(0), 11) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const half = m.size / 2 - 12;
  const open = (x, z) => !m.boxes.some(b => !b.ground && x > b.minX - 1.5 && x < b.maxX + 1.5 && z > b.minZ - 1.5 && z < b.maxZ + 1.5 && b.maxY > 0.01 && b.minY < 3)
    && (m.floorY >= 0 || m.boxes.some(b => b.ground && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ))
    && !m.pickups.some(p => Math.hypot(p.x - x, p.z - z) < 12) && !m.spawns.flat().some(s => Math.hypot(s.x - x, s.z - z) < 12);
  const want = [['health'], ['health'], ['health'], ['health'], ['health'], ['health'], ['power', 'damage'], ['power', 'speed'], ['power', 'health'], ['power', 'damage'], ['power', 'speed'], ['power', 'health']];
  for (let i = 0; i < 800 && want.length; i++) {
    const x = (rnd() * 2 - 1) * half, z = (rnd() * 2 - 1) * half;
    if (!open(x, z)) continue;
    const [kind, p] = want.shift();
    m.pickups.push(p ? { kind, p, x, z, y: 0.5 } : { kind, x, z, y: 0.5 });
  }
  return m;
}

export const MAPS = [foundry(), canyon(), neon()].map(m => scaleMap(addPickups(addTunnels(addDecor(m)))));
export const MAP_BY_ID = Object.fromEntries(MAPS.map(m => [m.id, m]));
