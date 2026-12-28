// Static world geometry: axis-aligned boxes + a floor plane. Collision + raycasts.
import { PLAYER_R, PLAYER_H } from './constants.js';

const CELL = 4;
const EPS = 1e-4;

export class World {
  constructor(map) {
    this.map = map;
    this.floorY = map.floorY ?? 0;
    this.half = map.size / 2;
    this.boxes = map.boxes.map((b, i) => ({ ...b, i }));
    this.n = Math.ceil(map.size / CELL) + 2;
    this.grid = new Array(this.n * this.n);
    for (let i = 0; i < this.grid.length; i++) this.grid[i] = [];
    for (const b of this.boxes) {
      if (b.noCollide) continue;
      const x0 = this.cell(b.minX), x1 = this.cell(b.maxX), z0 = this.cell(b.minZ), z1 = this.cell(b.maxZ);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) this.grid[z * this.n + x].push(b);
    }
    this.stamp = 0;
    this.solid = this.boxes.filter(b => !b.noCollide);
  }

  cell(v) { return Math.max(0, Math.min(this.n - 1, Math.floor((v + this.half) / CELL) + 1)); }

  // Visit boxes overlapping the given XZ rect.
  query(minX, minZ, maxX, maxZ, fn) {
    const s = ++this.stamp;
    const x0 = this.cell(minX), x1 = this.cell(maxX), z0 = this.cell(minZ), z1 = this.cell(maxZ);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const list = this.grid[z * this.n + x];
      for (let k = 0; k < list.length; k++) {
        const b = list[k];
        if (b._s === s) continue;
        b._s = s;
        if (fn(b) === true) return true;
      }
    }
    return false;
  }

  // First box overlapping a player volume at feet position (x,y,z), or null.
  collide(x, y, z, r = PLAYER_R, h = PLAYER_H) {
    let hit = null;
    const minX = x - r, maxX = x + r, minZ = z - r, maxZ = z + r, minY = y, maxY = y + h;
    this.query(minX, minZ, maxX, maxZ, b => {
      if (b.minX < maxX - EPS && b.maxX > minX + EPS && b.minZ < maxZ - EPS && b.maxZ > minZ + EPS &&
          b.minY < maxY - EPS && b.maxY > minY + EPS) { hit = b; return true; }
      return false;
    });
    if (!hit) {
      const lim = this.half - r;
      if (x < -lim || x > lim || z < -lim || z > lim) return BOUNDS;
    }
    return hit;
  }

  // Highest support surface under (x,z) at or below y (within the player's footprint).
  groundBelow(x, y, z, r = PLAYER_R) {
    let best = this.floorY;
    this.query(x - r, z - r, x + r, z + r, b => {
      if (b.minX < x + r && b.maxX > x - r && b.minZ < z + r && b.maxZ > z - r && b.maxY <= y + 0.01 && b.maxY > best) best = b.maxY;
      return false;
    });
    return best;
  }

  // Ray vs boxes + floor. d must be normalized. Returns distance (or maxDist) and normal.
  raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    let best = maxDist, nx = 0, ny = 0, nz = 0;
    if (dy < 0) {
      const t = (this.floorY - oy) / dy;
      if (t >= 0 && t < best) { best = t; nx = 0; ny = 1; nz = 0; }
    }
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    const boxes = this.solid;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      let t1 = (b.minX - ox) * ix, t2 = (b.maxX - ox) * ix;
      let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2), ax = 0;
      t1 = (b.minY - oy) * iy; t2 = (b.maxY - oy) * iy;
      let a = Math.min(t1, t2), c = Math.max(t1, t2);
      if (a > tmin) { tmin = a; ax = 1; }
      if (c < tmax) tmax = c;
      t1 = (b.minZ - oz) * iz; t2 = (b.maxZ - oz) * iz;
      a = Math.min(t1, t2); c = Math.max(t1, t2);
      if (a > tmin) { tmin = a; ax = 2; }
      if (c < tmax) tmax = c;
      if (tmax >= Math.max(tmin, 0) && tmin < best && tmin >= 0) {
        best = tmin;
        nx = ax === 0 ? -Math.sign(dx) : 0; ny = ax === 1 ? -Math.sign(dy) : 0; nz = ax === 2 ? -Math.sign(dz) : 0;
      }
    }
    return { t: best, nx, ny, nz, hit: best < maxDist };
  }

  // Line of sight between two points.
  los(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-6) return true;
    return !this.raycast(ax, ay, az, dx / d, dy / d, dz / d, d - 0.05).hit;
  }
}

const BOUNDS = { minX: 0, maxX: 0, minY: -1e9, maxY: 1e9, minZ: 0, maxZ: 0, bounds: true };

// Ray vs AABB (returns entry t or -1)
export function rayAABB(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ) {
  const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  let t1 = (minX - ox) * ix, t2 = (maxX - ox) * ix;
  let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2);
  t1 = (minY - oy) * iy; t2 = (maxY - oy) * iy;
  tmin = Math.max(tmin, Math.min(t1, t2)); tmax = Math.min(tmax, Math.max(t1, t2));
  t1 = (minZ - oz) * iz; t2 = (maxZ - oz) * iz;
  tmin = Math.max(tmin, Math.min(t1, t2)); tmax = Math.min(tmax, Math.max(t1, t2));
  if (tmax < Math.max(tmin, 0)) return -1;
  return Math.max(tmin, 0);
}
