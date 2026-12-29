// Auto-generated navigation graph on a 1m grid, supporting multiple floors (stairs, platforms, pits).
import { PLAYER_H, STEP_H } from './constants.js';

const NAV_R = 0.3;

export class NavGraph {
  // Compact layout (big procedural maps have ~400k nodes): nodes are numbered cell by cell, so a cell's nodes are
  // the range cellStart[c]..cellStart[c+1]; edges are CSR (adjStart / adjTo / adjCost); components via union-find.
  constructor(world) {
    this.world = world;
    const half = world.half;
    this.size = Math.round(half * 2);
    this.half = half;
    const S = this.size;
    const cellStart = new Int32Array(S * S + 1);
    let cap = S * S + 1024, xs = new Float32Array(cap), ys = new Float32Array(cap), zs = new Float32Array(cap), N = 0;
    const cands = [];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const c = j * S + i;
      cellStart[c] = N;
      const cx = -half + i + 0.5, cz = -half + j + 0.5;
      cands.length = 0; cands.push(world.floorY);
      world.query(cx - 0.01, cz - 0.01, cx + 0.01, cz + 0.01, b => {
        // inclusive (with a small margin): cell centres that sit exactly on a stair-step edge still get that step's height
        if (cx >= b.minX - 0.05 && cx <= b.maxX + 0.05 && cz >= b.minZ - 0.05 && cz <= b.maxZ + 0.05 && !cands.includes(b.maxY)) cands.push(b.maxY);
        return false;
      });
      cands.sort((a, b) => a - b);
      for (const h of cands) {
        if (world.collide(cx, h + 0.02, cz, NAV_R, PLAYER_H)) continue;
        if (N >= cap) { cap *= 2; const g = a => { const t = new Float32Array(cap); t.set(a); return t; }; xs = g(xs); ys = g(ys); zs = g(zs); }
        xs[N] = cx; ys[N] = h; zs[N] = cz; N++;
      }
    }
    cellStart[S * S] = N;
    this.cellStart = cellStart;
    this.N = N;
    this.x = xs.slice(0, N); this.y = ys.slice(0, N); this.z = zs.slice(0, N);

    // edges (CSR)
    const adjStart = new Int32Array(N + 1);
    let ecap = N * 6, adjTo = new Int32Array(ecap), adjCost = new Float32Array(ecap), E = 0;
    const parent = new Int32Array(N); for (let k = 0; k < N; k++) parent[k] = k;
    const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const c = j * S + i;
      for (let a = cellStart[c]; a < cellStart[c + 1]; a++) {
        adjStart[a] = E;
        const ay = this.y[a];
        for (const [di, dj] of dirs) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= S || nj >= S) continue;
          const nc = nj * S + ni;
          for (let b = cellStart[nc]; b < cellStart[nc + 1]; b++) {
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
            if (E >= ecap) { ecap *= 2; const t = new Int32Array(ecap); t.set(adjTo); adjTo = t; const u = new Float32Array(ecap); u.set(adjCost); adjCost = u; }
            adjTo[E] = b; adjCost[E] = Math.hypot(di, dj) + (dy < -STEP_H ? 2 : 0); E++;
            const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb;   // undirected connectivity
          }
        }
      }
    }
    adjStart[N] = E;
    this.adjStart = adjStart; this.adjTo = adjTo.slice(0, E); this.adjCost = adjCost.slice(0, E);

    // largest connected component => valid roam targets
    const comp = new Int32Array(N), count = new Int32Array(N);
    let best = 0;
    for (let k = 0; k < N; k++) { comp[k] = find(k); if (++count[comp[k]] > count[best]) best = comp[k]; }
    this.main = new Int32Array(count[best]);
    for (let k = 0, m = 0; k < N; k++) if (comp[k] === best) this.main[m++] = k;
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
        const c = j * S + i;
        for (let n = this.cellStart[c]; n < this.cellStart[c + 1]; n++) {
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
    const { g, came, seen, closed, x, y, z, adjStart, adjTo, adjCost } = this;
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
      for (let k = adjStart[u]; k < adjStart[u + 1]; k++) {
        const v = adjTo[k];
        if (closed[v] === id) continue;
        const ng = g[u] + adjCost[k];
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
