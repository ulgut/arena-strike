// Auto-generated navigation graph on a 1m grid, supporting multiple floors (stairs, platforms, pits).
import { PLAYER_H, STEP_H } from './constants.js';

const NAV_R = 0.3;

export class NavGraph {
  constructor(world) {
    this.world = world;
    const half = world.half;
    this.size = Math.round(half * 2);
    this.half = half;
    const S = this.size;
    this.cellNodes = new Array(S * S);
    const xs = [], ys = [], zs = [];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const cx = -half + i + 0.5, cz = -half + j + 0.5;
      const cands = new Set([world.floorY]);
      world.query(cx - 0.01, cz - 0.01, cx + 0.01, cz + 0.01, b => {
        // inclusive (with a small margin): cell centres that sit exactly on a stair-step edge still get that step's height
        if (cx >= b.minX - 0.05 && cx <= b.maxX + 0.05 && cz >= b.minZ - 0.05 && cz <= b.maxZ + 0.05) cands.add(b.maxY);
        return false;
      });
      const list = [];
      for (const h of [...cands].sort((a, b) => a - b)) {
        if (world.collide(cx, h + 0.02, cz, NAV_R, PLAYER_H)) continue;
        // supported? (floor or a box top at exactly h)
        list.push(xs.length);
        xs.push(cx); ys.push(h); zs.push(cz);
      }
      this.cellNodes[j * S + i] = list;
    }
    const N = xs.length;
    this.N = N;
    this.x = Float32Array.from(xs); this.y = Float32Array.from(ys); this.z = Float32Array.from(zs);
    this.cellOf = new Int32Array(N);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) for (const n of this.cellNodes[j * S + i]) this.cellOf[n] = j * S + i;

    // edges
    const adj = new Array(N);
    for (let n = 0; n < N; n++) adj[n] = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      for (const a of this.cellNodes[j * S + i]) {
        const ay = this.y[a];
        for (const [di, dj] of dirs) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= S || nj >= S) continue;
          for (const b of this.cellNodes[nj * S + ni]) {
            const dy = this.y[b] - ay;
            if (dy > STEP_H) continue;
            if (dy < -6.5) continue;
            const top = Math.max(ay, this.y[b]);
            const mx = (this.x[a] + this.x[b]) / 2, mz = (this.z[a] + this.z[b]) / 2;
            if (world.collide(mx, top + 0.05, mz, NAV_R, PLAYER_H - 0.1)) continue;
            if (di !== 0 && dj !== 0) {
              if (world.collide(this.x[a] + di, top + 0.05, this.z[a], NAV_R, PLAYER_H - 0.1)) continue;
              if (world.collide(this.x[a], top + 0.05, this.z[a] + dj, NAV_R, PLAYER_H - 0.1)) continue;
              if (Math.abs(dy) > 0.01) continue;
            }
            // a drop must be off an edge (no step to land on) - fine as is
            const cost = Math.hypot(di, dj) + (dy < -STEP_H ? 2 : 0);
            adj[a].push(b, cost);
          }
        }
      }
    }
    this.adj = adj;

    // largest connected component (undirected) => valid roam targets
    const comp = new Int32Array(N).fill(-1);
    const radj = new Array(N); for (let n = 0; n < N; n++) radj[n] = [];
    for (let a = 0; a < N; a++) for (let k = 0; k < adj[a].length; k += 2) radj[adj[a][k]].push(a);
    let best = -1, bestSize = 0, c = 0;
    for (let s = 0; s < N; s++) {
      if (comp[s] >= 0) continue;
      const stack = [s]; comp[s] = c; let size = 0;
      while (stack.length) {
        const u = stack.pop(); size++;
        const e = adj[u];
        for (let k = 0; k < e.length; k += 2) if (comp[e[k]] < 0) { comp[e[k]] = c; stack.push(e[k]); }
        for (const v of radj[u]) if (comp[v] < 0) { comp[v] = c; stack.push(v); }
      }
      if (size > bestSize) { bestSize = size; best = c; }
      c++;
    }
    this.main = [];
    for (let n = 0; n < N; n++) if (comp[n] === best) this.main.push(n);
    this.comp = comp; this.mainComp = best;
    this.g = new Float32Array(N); this.came = new Int32Array(N); this.seen = new Int32Array(N); this.closed = new Int32Array(N);
    this.searchId = 0;
  }

  nearest(x, y, z) {
    const S = this.size;
    const ci = Math.floor(x + this.half), cj = Math.floor(z + this.half);
    let best = -1, bd = 1e9;
    for (let r = 0; r <= 3 && best < 0; r++) {
      for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= S || j >= S) continue;
        if (r > 0 && Math.abs(i - ci) < r && Math.abs(j - cj) < r) continue;
        for (const n of this.cellNodes[j * S + i]) {
          const dy = this.y[n] - y;
          if (dy > 1.0) continue; // above us
          const d = Math.hypot(this.x[n] - x, this.z[n] - z) + Math.abs(dy) * 2;
          if (d < bd) { bd = d; best = n; }
        }
      }
    }
    return best;
  }

  randomMain() { return this.main[(Math.random() * this.main.length) | 0]; }

  // A* returning array of node ids (start excluded) or null.
  path(start, goal, maxIter = 12000) {
    if (start < 0 || goal < 0) return null;
    if (start === goal) return [goal];
    const id = ++this.searchId;
    const { g, came, seen, closed, x, y, z, adj } = this;
    const heap = new Heap();
    // weighted A* (x1.5): far fewer expansions on big open maps, paths stay near-optimal
    const h = n => 1.5 * Math.hypot(x[n] - x[goal], (y[n] - y[goal]) * 0.5, z[n] - z[goal]);
    seen[start] = id; g[start] = 0; came[start] = -1;
    heap.push(start, h(start));
    let it = 0;
    while (heap.size && it++ < maxIter) {
      const u = heap.pop();
      if (closed[u] === id) continue;
      closed[u] = id;
      if (u === goal) {
        const out = [];
        for (let n = goal; n !== start; n = came[n]) out.push(n);
        out.reverse();
        return out;
      }
      const e = adj[u];
      for (let k = 0; k < e.length; k += 2) {
        const v = e[k];
        if (closed[v] === id) continue;
        const ng = g[u] + e[k + 1];
        if (seen[v] !== id || ng < g[v]) {
          seen[v] = id; g[v] = ng; came[v] = u;
          heap.push(v, ng + h(v));
        }
      }
    }
    return null;
  }
}

class Heap {
  constructor() { this.k = []; this.p = []; this.size = 0; }
  push(key, pri) {
    const k = this.k, p = this.p; let i = this.size++;
    k[i] = key; p[i] = pri;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (p[par] <= p[i]) break;
      [k[i], k[par]] = [k[par], k[i]]; [p[i], p[par]] = [p[par], p[i]]; i = par;
    }
  }
  pop() {
    const k = this.k, p = this.p; const top = k[0];
    this.size--;
    if (this.size > 0) {
      k[0] = k[this.size]; p[0] = p[this.size];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < this.size && p[l] < p[m]) m = l;
        if (r < this.size && p[r] < p[m]) m = r;
        if (m === i) break;
        [k[i], k[m]] = [k[m], k[i]]; [p[i], p[m]] = [p[m], p[i]]; i = m;
      }
    }
    return top;
  }
}
