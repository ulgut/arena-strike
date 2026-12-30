// Three.js renderer: map building, avatars, first-person viewmodels, effects.
import * as THREE from 'three';
import { getTexture, radialSprite, textSprite } from './textures.js';
import { makeSoldier, setSoldierGun, makeGun, makePickup, makeGrenade, makeCamera, makeDrone, makeJet, makeHeli, makeChute, makeJeep, makeTank, makeBoat, makeTankWreck, makeHeliWreck, makeDebris, makeHeldItem, makeShell } from './models.js';
import { ITEM_INFO } from './hotbar.js';
import { EYE_H, CROUCH_EYE, TEAMS, EMOTES } from '../sim/constants.js';
import { WEAPONS } from '../sim/weapons.js';
import { sfx } from './audio.js';

const MAT_DEFAULTS = {
  concrete: { tint: 0xb8bcc0, scale: 4, rough: 0.92 },
  metal: { tint: 0x8a9099, scale: 2, rough: 0.55, metal: 0.45 },
  crate: { tint: 0xffffff, scale: 0, rough: 0.85 },
  container: { tint: 0xb5452f, scale: 2.5, rough: 0.6, metal: 0.3 },
  sand: { tint: 0xd9b27c, scale: 6, rough: 1 },
  rock: { tint: 0xa0704a, scale: 5, rough: 0.95 },
  sandstone: { tint: 0xd8b98a, scale: 4, rough: 0.9 },
  brick: { tint: 0xffffff, scale: 3, rough: 0.9 },
  asphalt: { tint: 0x4a4a52, scale: 6, rough: 0.95 },
  plaster: { tint: 0x9aa4ae, scale: 4, rough: 0.9 },
  neon: { tint: 0xffffff, scale: 0, basic: true },
};

// Interpolate between the previous and current simulation tick (no lerp across teleports/respawns).
export function interp(p, alpha) {
  if (p.px == null || Math.abs(p.x - p.px) + Math.abs(p.z - p.pz) > 3) return { x: p.x, y: p.y, z: p.z, yaw: p.yaw };
  let dy = p.yaw - p.pyaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  return { x: p.px + (p.x - p.px) * alpha, y: p.py + (p.y - p.py) * alpha, z: p.pz + (p.z - p.pz) * alpha, yaw: p.pyaw + dy * alpha };
}

export const isMobile = () => matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

// X-ray silhouette: simple body shape that ignores depth so it shows through walls.
function makeGhost(team) {
  const m = new THREE.MeshBasicMaterial({ color: TEAMS[team].color, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, toneMapped: false });
  const g = new THREE.Group();
  for (const [w, h, d, y] of [[0.5, 0.9, 0.3, 0.45], [0.6, 0.7, 0.38, 1.25], [0.34, 0.34, 0.34, 1.75]]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.y = y; b.renderOrder = 999; g.add(b);
  }
  g.visible = false; g.material = m;
  return g;
}

export const wid = p => p.wid || (p.weapons && p.weapons[p.cur] && p.weapons[p.cur].id) || 'rifle';

export class Renderer {
  // backend: 'webgpu' | 'webgl'. The 'three' import map decides which build is loaded (see index.html).
  static async create(container) {
    const rd = new Renderer();
    let r;
    if (THREE.WebGPURenderer) {
      r = new THREE.WebGPURenderer({ antialias: true, powerPreference: 'high-performance' });
      await r.init();
      rd.backend = r.backend && r.backend.isWebGPUBackend ? 'webgpu' : 'webgl2 (webgpu fallback)';
    } else {
      r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      rd.backend = 'webgl2';
    }
    rd.init(container, r);
    return rd;
  }

  init(container, r) {
    this.container = container;
    this.applyQuality(localStorage.getItem('fpsg1.quality') || (isMobile() ? 'low' : 'auto'), r);
    r.setPixelRatio(this.dpr);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.WebGPURenderer ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.autoClear = false;
    container.appendChild(r.domElement);
    this.r = r;
    this.flashTex = radialSprite('rgba(255,200,90,1)');
    this.views = [];
    this.avatars = new Map();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  get canvas() { return this.r.domElement; }

  // Graphics quality: 'auto' (adaptive resolution, starts high), 'high', 'medium', 'low'.
  applyQuality(q, r = this.r) {
    const dpr = window.devicePixelRatio || 1;
    this.quality = q;
    const P = { high: [Math.min(dpr, 2), 4096], auto: [Math.min(dpr, 2), 2048], medium: [Math.min(dpr, 1.5), 2048], low: [1, 1024] }[q] || [Math.min(dpr, 2), 2048];
    this.maxDpr = P[0]; this.shadowSize = P[1];
    this.minDpr = q === 'auto' ? Math.min(1, this.maxDpr) * 0.75 : this.maxDpr;
    this.dpr = this.maxDpr;
    if (r && r.setPixelRatio && this.w) { r.setPixelRatio(this.dpr); this.resize(); }
  }

  // Adaptive resolution: step the pixel ratio down when frames are slow, back up when there's headroom.
  adapt(dt) {
    if (this.quality !== 'auto') return;
    this.ema = this.ema == null ? dt : this.ema * 0.95 + dt * 0.05;
    this.adaptT = (this.adaptT || 0) + dt;
    if (this.adaptT < 1) return;
    this.adaptT = 0;
    let next = this.dpr;
    if (this.ema > 1 / 48) { next = Math.max(this.minDpr, this.dpr - 0.25); this.fast = 0; }
    else if (this.ema < 1 / 75) { this.fast = (this.fast || 0) + 1; if (this.fast >= 3) { next = Math.min(this.maxDpr, this.dpr + 0.25); this.fast = 0; } }
    else this.fast = 0;
    if (next !== this.dpr) { this.dpr = next; this.r.setPixelRatio(next); this.resize(); }
  }

  // Resizing a canvas wipes it. Mobile Safari fires 'resize' constantly (toolbars sliding, Control Center), and
  // the wiped canvas used to be shown until the next frame: short black flashes. So: skip no-op resizes, and
  // redraw immediately after a real one.
  resize() {
    const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight;
    if (w === this.w && h === this.h && this.dpr === this.sizedDpr) return;
    this.r.setSize(w, h);
    this.w = w; this.h = h; this.sizedDpr = this.dpr;
    this.layoutViews();
    if (this.scene && this.views && this.views.length) { try { this.render(); } catch { /* first frame not ready yet */ } }
  }

  // ------------------------------------------------------------ map
  loadMap(map) {
    this.dispose();
    const scene = new THREE.Scene();
    this.scene = scene;
    this.map = map;
    const th = map.theme;
    scene.fog = new THREE.Fog(th.fog, th.fogNear, th.fogFar);
    scene.background = new THREE.Color(th.fog);

    // sky: equirectangular canvas gradient (+ sun glow, stars). Works on both WebGL and WebGPU backends.
    scene.background = skyTexture(th);

    // lights
    scene.add(new THREE.HemisphereLight(th.hemiSky, th.hemiGround, th.hemiInt));
    const sun = new THREE.DirectionalLight(th.sun, th.sunInt);
    const sd = new THREE.Vector3(...th.sunDir).normalize();
    sun.position.copy(sd).multiplyScalar(120);
    sun.castShadow = true;
    const half = map.size / 2;
    const SH = Math.min(half + 5, 90);   // the shadow box follows the camera (see cullAndShadow)
    Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 400 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.set(this.shadowSize, this.shadowSize);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.camera.layers.enableAll();
    scene.add(sun); scene.add(sun.target);

    // static geometry: streamed in 64 m chunks. Each chunk is one lit mesh (a geometry group per material) + one
    // unlit neon mesh; chunks beyond the fog are hidden every frame, and the camera frustum culls the rest.
    // Boxes bigger than a chunk (ground slabs, outer walls) are split at chunk borders so every piece culls locally.
    const CH = 96;
    const chunkMap = new Map();
    const chunkOf = (x, z) => { const i = Math.floor(x / CH), j = Math.floor(z / CH), k = i + ',' + j; if (!chunkMap.has(k)) chunkMap.set(k, { i, j, groups: new Map() }); return chunkMap.get(k); };
    map.boxes.forEach((b, i) => {
      if (b.hidden) return;   // decor collision volumes (the wreck model is drawn instead)
      const i0 = Math.floor(b.minX / CH), i1 = Math.floor((b.maxX - 1e-6) / CH), j0 = Math.floor(b.minZ / CH), j1 = Math.floor((b.maxZ - 1e-6) / CH);
      for (let ci = i0; ci <= i1; ci++) for (let cj = j0; cj <= j1; cj++) {
        const piece = (i0 === i1 && j0 === j1) ? b : { ...b, minX: Math.max(b.minX, ci * CH), maxX: Math.min(b.maxX, (ci + 1) * CH), minZ: Math.max(b.minZ, cj * CH), maxZ: Math.min(b.maxZ, (cj + 1) * CH) };
        const ch = chunkOf((piece.minX + piece.maxX) / 2, (piece.minZ + piece.maxZ) / 2);
        if (!ch.groups.has(b.mat)) ch.groups.set(b.mat, { pos: [], nor: [], uv: [], col: [], idx: [] });
        // Anti z-fighting: inflate every box by a few mm, different per box, so faces that share a plane
        // (wall + roof slab, stairs + ground, parapets) never have identical depth and can't flicker.
        addBox(ch.groups.get(b.mat), piece, MAT_DEFAULTS[b.mat] || MAT_DEFAULTS.concrete, b.ground ? 0 : 0.004 + 0.004 * (i % 4));
      }
    });
    const mats = new Map();
    const matFor = key => {
      if (!mats.has(key)) {
        const d = MAT_DEFAULTS[key] || MAT_DEFAULTS.concrete;
        mats.set(key, d.basic ? new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false })
          : new THREE.MeshStandardMaterial({ map: getTexture(key), vertexColors: true, roughness: d.rough, metalness: d.metal || 0 }));
      }
      return mats.get(key);
    };
    this.chunks = [];
    for (const ch of chunkMap.values()) {
      for (const basic of [false, true]) {
        const keys = [...ch.groups.keys()].filter(k => !!(MAT_DEFAULTS[k] || MAT_DEFAULTS.concrete).basic === basic);
        if (!keys.length) continue;
        const pos = [], nor = [], uv = [], col = [], idx = [], geo = new THREE.BufferGeometry(), mlist = [];
        for (const k of keys) {
          const g = ch.groups.get(k), base = pos.length / 3, start = idx.length;
          pos.push(...g.pos); nor.push(...g.nor); uv.push(...g.uv); col.push(...g.col);
          for (const v of g.idx) idx.push(v + base);
          geo.addGroup(start, g.idx.length, mlist.length); mlist.push(matFor(k));
        }
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setIndex(idx);
        geo.computeBoundingSphere();
        const mesh = new THREE.Mesh(geo, mlist);
        mesh.castShadow = !basic; mesh.receiveShadow = !basic;
        scene.add(mesh);
        this.chunks.push({ obj: mesh, x: (ch.i + 0.5) * CH, z: (ch.j + 0.5) * CH, r: geo.boundingSphere.radius });
      }
    }
    this.sun = sun; this.sunDir = sd;
    this.drawDist = th.fogFar + 30;
    const neonBoxes = [];
    for (const b of map.boxes) if (b.mat === 'neon') neonBoxes.push(b);
    // floor plane (below pits)
    const ft = getTexture(th.floorMat).clone(); ft.needsUpdate = true;
    ft.repeat.set(map.size / 6, map.size / 6);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(map.size, map.size), new THREE.MeshStandardMaterial({ map: ft, color: th.floorTint, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = map.floorY; floor.receiveShadow = true;
    scene.add(floor);
    // outer terrain to hide the void beyond the walls
    // (four strips around the arena only — a single big plane used to cover the pits/canals like a thin sheet)
    const outerMat = new THREE.MeshStandardMaterial({ color: th.floorTint, roughness: 1 });
    const hs = map.size / 2, far = 1000;
    for (const [w, d, x, z] of [[far * 2, far - hs, 0, -(hs + far) / 2], [far * 2, far - hs, 0, (hs + far) / 2], [far - hs, map.size, -(hs + far) / 2, 0], [far - hs, map.size, (hs + far) / 2, 0]]) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, d), outerMat);
      strip.rotation.x = -Math.PI / 2; strip.position.set(x, -0.05, z); scene.add(strip);
    }

    // neon glow lights (a few, static)
    if (th.night) {
      neonBoxes.sort((a, b) => (b.maxX - b.minX + b.maxZ - b.minZ) - (a.maxX - a.minX + a.maxZ - a.minZ));
      for (const b of neonBoxes.slice(0, 3)) {
        const l = new THREE.PointLight(b.tint, 30, 22, 1.6);
        l.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2);
        scene.add(l);
      }
      for (const [x, z] of [[0, 38], [0, -38]]) {
        const l = new THREE.PointLight(0xffb070, 60, 45, 1.5); l.position.set(x, 8, z); scene.add(l);
      }
    }

    // water (flooded pits / canals)
    for (const w of map.water || []) {
      const wm = new THREE.Mesh(new THREE.PlaneGeometry(w.maxX - w.minX, w.maxZ - w.minZ, 1, 1).rotateX(-Math.PI / 2),
        // clear, non-mirror water: glossy/metallic water reflected the sky at grazing angles and looked like a solid grey sheet
        new THREE.MeshStandardMaterial({ color: th.night ? 0x1a4a5e : 0x2f7f92, transparent: true, opacity: 0.5, roughness: 0.55, metalness: 0, depthWrite: false }));
      wm.position.set((w.minX + w.maxX) / 2, w.y, (w.minZ + w.maxZ) / 2);
      wm.receiveShadow = true;
      scene.add(wm);
    }
    // battlefield decor: wrecks + fires (flames are flickering additive sprites, smoke columns rise and loop)
    this.fires = [];
    const flameTex = radialSprite('rgba(255,150,40,1)'), smokeTex2 = radialSprite('rgba(95,92,88,1)');
    for (const d of map.decor || []) {
      const base = new THREE.Group();
      base.position.set(d.x, 0, d.z); base.rotation.y = d.yaw;
      base.add(d.kind === 'tank' ? makeTankWreck() : d.kind === 'heli' ? makeHeliWreck() : makeDebris());
      scene.add(base);
      this.chunks.push({ obj: base, x: d.x, z: d.z, r: 8 });
      const fx = new THREE.Group(); fx.position.set(d.x, d.kind === 'heli' ? 1.5 : d.kind === 'tank' ? 1.6 : 0.3, d.z); scene.add(fx);
      const flames = [], smoke = [];
      for (let i = 0; i < 5; i++) {
        const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
        f.position.set((Math.random() - 0.5) * 1.2, 0.3 + i * 0.25, (Math.random() - 0.5) * 1.2); fx.add(f); flames.push({ s: f, ph: Math.random() * 6 });
      }
      for (let i = 0; i < 6; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex2, transparent: true, depthWrite: false, opacity: 0.5 }));
        fx.add(s); smoke.push({ s, t: i / 6 });
      }
      this.fires.push({ fx, flames, smoke, x: d.x, z: d.z, big: d.kind !== 'fire' });
    }
    // insertion stunts: wrecked cars in each tank lane (get flattened), a jump ramp in each boat canal
    this.crushables = [];
    const wreckMat = new THREE.MeshStandardMaterial({ color: 0x5b3a2a, roughness: 0.9 }), glassMat = new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.3 });
    for (const t of map.tunnels || []) for (const f of [0.5, 0.85]) {
      const car = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.8, 4), wreckMat); body.position.y = 0.6; car.add(body);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.6, 2), glassMat); cab.position.set(0, 1.3, 0.2); car.add(cab);
      for (const m of [body, cab]) { m.castShadow = true; m.receiveShadow = true; }
      // on the actual drive-in segment (mouth -> inside point), so the tank goes right over them
      const x = t.mouth[0] + (t.inside[0] - t.mouth[0]) * f, z = t.mouth[1] + (t.inside[1] - t.mouth[1]) * f;
      car.position.set(x, map.floorY >= 0 ? 0 : 0, z); car.rotation.y = Math.random() * 3;
      scene.add(car); this.crushables.push({ obj: car, x, z, crushedAt: -1 });
    }
    this.ramps = [];
    for (const w of map.water || []) if (w.entry) for (const r of w.routes) {
      const [a, b] = r, len = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
      // first point inside the arena along the route, then 10 m further in (where the boat path jumps)
      const half = map.size / 2;
      let s = 0; while (s < len && (Math.abs(a[0] + dx * s) > half || Math.abs(a[1] + dz * s) > half)) s += 0.5;
      const rx = a[0] + dx * (s + 7), rz = a[1] + dz * (s + 7);
      const ramp = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.25, 5), new THREE.MeshStandardMaterial({ color: 0x7a6040, roughness: 0.85 }));
      ramp.position.set(rx, w.y + 0.45, rz); ramp.rotation.set(0, Math.atan2(dx, dz), 0); ramp.rotateX(-0.28);
      ramp.castShadow = true; scene.add(ramp); this.ramps.push(ramp);
    }
    this.waterY = (map.water && map.water[0]) ? map.water[0].y : null;
    // pickups
    this.pickupMeshes = [];

    // effects pools
    this.tracers = [];
    const trGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    for (let i = 0; i < 96; i++) {
      const m = new THREE.Mesh(trGeo, new THREE.MeshBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      m.visible = false; scene.add(m); this.tracers.push({ m, life: 0 });
    }
    this.sparks = [];
    const sparkTex = radialSprite('rgba(255,220,150,1)');
    const bloodTex = radialSprite('rgba(220,30,30,1)');
    for (let i = 0; i < 96; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      s.visible = false; scene.add(s); this.sparks.push({ s, life: 0, max: 0.2 });
    }
    this.bloodTex = bloodTex; this.sparkTex = sparkTex;
    this.flashTex = radialSprite('rgba(255,200,90,1)');
    this.trIdx = 0; this.spIdx = 0;
    this.avatars = new Map();
    this.entMeshes = new Map();
    // explosion pools: fireballs (additive), smoke (normal blend), shockwave rings
    this.fireTex = radialSprite('rgba(255,170,60,1)');
    this.smokeTex = radialSprite('rgba(70,70,70,1)');
    this.booms = [];
    for (let i = 0; i < 40; i++) {
      const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.fireTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      const sm = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.smokeTex, transparent: true, depthWrite: false }));
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd2a0, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      f.visible = sm.visible = ring.visible = false;
      scene.add(f); scene.add(sm); scene.add(ring);
      this.booms.push({ f, sm, ring, t: 0, life: 0, r: 1 });
    }
    this.boomIdx = 0;
    this.shake = 0;
    this.setViews(this.views.map(v => v.pid));
  }

  addPickup(pk) { if (!this.scene || !this.pickupMeshes) return; const m = makePickup(pk); this.scene.add(m); this.pickupMeshes[pk.i] = m; }

  setPickups(pickups) {
    for (const m of this.pickupMeshes || []) this.scene.remove(m);
    this.pickupMeshes = pickups.map(pk => { const m = makePickup(pk); this.scene.add(m); return m; });
  }

  dispose() {
    if (!this.scene) return;
    this.scene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && !o.material.map?.isCanvasTexture) o.material.dispose?.();
    });
    this.scene = null;
  }

  // ------------------------------------------------------------ views
  setViews(pids) {
    this.views = pids.map((pid, i) => {
      const cam = new THREE.PerspectiveCamera(75, 1, 0.08, 1200);
      cam.rotation.order = 'YXZ';
      cam.layers.enable(0);
      for (let j = 0; j < 4; j++) if (j !== i) cam.layers.enable(1 + j);
      const vmScene = new THREE.Scene();
      vmScene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
      const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(1, 2, 1); vmScene.add(dl);
      const vmCam = new THREE.PerspectiveCamera(62, 1, 0.01, 10);
      const vmRoot = new THREE.Group(); vmScene.add(vmRoot);
      const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      flash.visible = false; flash.scale.setScalar(0.25);
      vmScene.add(flash);
      return { pid, i, cam, vmScene, vmCam, vmRoot, gun: null, gunId: null, flash, flashT: 0, kick: 0, camKick: 0, bobT: 0, camY: null, rect: [0, 0, 1, 1], zoomF: 1, deathT: 0 };
    });
    this.layoutViews();
  }

  layoutViews() {
    const n = this.views.length;
    this.views.forEach((v, i) => {
      v.rect = n === 2 ? [i * 0.5, 0, 0.5, 1] : [0, 0, 1, 1];
      const aspect = (v.rect[2] * this.w) / (v.rect[3] * this.h);
      v.cam.aspect = aspect; v.cam.updateProjectionMatrix();
      v.vmCam.aspect = aspect; v.vmCam.updateProjectionMatrix();
    });
  }

  // ------------------------------------------------------------ per-frame
  update(state, dt) {
    if (!this.scene) return;
    const time = state.time;
    const alpha = state.alpha ?? 1;
    const localIdx = new Map(this.views.map(v => [v.pid, v.i]));
    const seen = new Set();
    for (const p of state.players.values()) {
      seen.add(p.id);
      let a = this.avatars.get(p.id);
      if (!a) {
        a = { obj: makeSoldier(p.team), lastX: p.x, lastZ: p.z, walk: 0, deadT: 0, team: p.team };
        const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: textSprite(p.name, TEAMS[p.team].css), depthWrite: false, transparent: true }));
        tag.scale.set(2, 0.5, 1); tag.position.y = 2.35; a.obj.add(tag); a.tag = tag;
        this.scene.add(a.obj);
        this.avatars.set(p.id, a);
        const li = localIdx.get(p.id);
        if (li != null) { a.layer = 1 + li; a.obj.traverse(o => o.layers.set(a.layer)); }
        a.ghost = makeGhost(p.team); this.scene.add(a.ghost);
      }
      const o = a.obj;
      if (setSoldierGun(o, wid(p)) && a.layer != null) o.userData.gun.traverse(x => x.layers.set(a.layer));
      const shownDead = !p.alive || (this.forceDead && this.forceDead.has(p.id));   // victory cinematic: fallen enemies
      if (!shownDead) {
        a.deadT = 0; a.falling = false; a.fallY = null;
        o.visible = true;
        const ip = interp(p, alpha);
        o.position.set(ip.x, ip.y, ip.z);
        o.rotation.set(0, ip.yaw, 0);
        const u = o.userData;
        if (!a.chute) { a.chute = makeChute(p.team); o.add(a.chute); if (a.layer != null) a.chute.traverse(x => x.layers.set(a.layer)); }
        const freefall = p.drop === 'free' || p.drop === 'exit', chuting = p.drop === 'chute';
        o.visible = p.drop !== 'heli';
        a.chute.visible = true;   // packed = tiny scale (keeps it compiled; no stall when it opens)
        if (chuting) { a.chuteOpen = Math.min(1, (a.chuteOpen || 0) + dt * 3); a.chute.scale.set(a.chuteOpen, 0.3 + a.chuteOpen * 0.7, a.chuteOpen); a.chute.rotation.z = Math.sin(time * 1.7) * 0.08; o.rotation.z = Math.sin(time * 1.7) * 0.05; }
        else { a.chuteOpen = 0; a.chute.scale.setScalar(0.001); }
        if (freefall) o.rotation.x = -1.25;   // belly-down skydive
        // velocity-driven walk cycle (smoothed), split into forward/side components
        const vx = p.vx || 0, vz = p.vz || 0;
        const sp = Math.hypot(vx, vz);
        a.sp = (a.sp ?? sp) + (sp - (a.sp ?? sp)) * Math.min(1, dt * 10);
        const fwdV = -(vx * Math.sin(ip.yaw) + vz * Math.cos(ip.yaw));
        a.walk += a.sp * dt * 1.7 * (fwdV < -0.5 ? -1 : 1);
        const amp = Math.min(1, a.sp / 6) * 0.75;
        const air = p.onGround === false;
        a.air = (a.air || 0) + ((air ? 1 : 0) - (a.air || 0)) * Math.min(1, dt * 12);
        const swing = Math.sin(a.walk) * amp * (1 - a.air);
        a.cr = (a.cr || 0) + ((p.crouch ? 1 : 0) - (a.cr || 0)) * Math.min(1, dt * 12);
        u.legs[0].rotation.x = swing * (1 - a.cr * 0.6) - a.air * 0.6 + a.cr * 1.0;
        u.legs[1].rotation.x = -swing * (1 - a.cr * 0.6) + a.air * 0.3 + a.cr * 0.5;
        if (p.drop) { u.legs[0].rotation.x = 0.25 + Math.sin(time * 3) * 0.15; u.legs[1].rotation.x = -0.1 - Math.sin(time * 3) * 0.15; }
        // seated in a vehicle (jeep / tank hatch / boat): sit facing the vehicle, upper body turns to aim
        const veh = (p.ride || p.riding) ? this.vehicleNear(state, p) : null;
        if (veh) {
          const SEAT = { J: [-0.45, 0.6, 0.25], T: [0.5, 1.75, 0.55], B: [0, 0.3, 0.75] }[veh.kind];
          const vy = veh.obj.rotation.y, c = Math.cos(vy), s = Math.sin(vy);
          o.position.set(veh.obj.position.x + SEAT[0] * c + SEAT[2] * s, veh.obj.position.y + SEAT[1], veh.obj.position.z - SEAT[0] * s + SEAT[2] * c);
          o.rotation.set(0, vy, 0);
          u.hips.position.y = 0.45; u.torso.position.y = 0.45;
          u.legs[0].rotation.x = u.legs[1].rotation.x = 1.45;
          let ty = ip.yaw - vy; ty = Math.atan2(Math.sin(ty), Math.cos(ty));
          u.torso.rotation.y = Math.max(-1.3, Math.min(1.3, ty));
          u.torso.rotation.x = 0;
        }
        u.hips.position.y = 0.92 - a.cr * 0.42;
        a.kick = Math.max(0, (a.kick || 0) - dt * 8);
        u.arms.rotation.x = p.pitch + a.kick * 0.12;
        u.arms.position.z = a.kick * 0.05;
        u.head.rotation.x = p.pitch * 0.5;
        // dual wield: second gun in the left hand
        if (p.dual && (!u.gun2 || u.gun2Id !== wid(p))) {
          if (u.gun2) u.arms.remove(u.gun2);
          u.gun2 = makeGun(wid(p)); u.gun2.scale.setScalar(1.25); u.gun2.position.set(-0.22, -0.07, -0.4); u.arms.add(u.gun2); u.gun2Id = wid(p);
          if (a.layer != null) u.gun2.traverse(x => x.layers.set(a.layer));
        }
        if (u.gun2) u.gun2.visible = !!p.dual;
        // emote animation
        u.torso.rotation.y = 0;
        if (a.emote && a.emote.t > 0) {
          a.emote.t -= dt;
          const et = 3 - a.emote.t;
          if (a.emote.e === 'wave') { u.arms.rotation.x = -1.6; u.arms.rotation.z = Math.sin(et * 10) * 0.4; }
          else if (a.emote.e === 'dance') { u.torso.rotation.y = Math.sin(et * 6) * 0.6; o.position.y += Math.abs(Math.sin(et * 8)) * 0.25; u.arms.rotation.x = Math.sin(et * 8) * 0.8 - 0.6; }
          else if (a.emote.e === 'salute') { u.arms.rotation.x = -1.2; u.head.rotation.x = 0.1; }
          else if (a.emote.e === 'facepalm') { u.arms.rotation.x = -1.0; u.head.rotation.x = 0.5; }
          else if (a.emote.e === 'lol') { u.torso.rotation.x = Math.sin(et * 14) * 0.1 - 0.1; }
          if (a.emote.t <= 0) { u.arms.rotation.z = 0; if (a.bubble) a.bubble.visible = false; }
        } else u.arms.rotation.z = 0;
        u.torso.rotation.x = -Math.min(1, a.sp / 7) * 0.12 * (fwdV < -0.5 ? -1 : 1);
        u.torso.rotation.z = 0;
        u.torso.position.y = 0.92 - a.cr * 0.42 + Math.abs(Math.cos(a.walk)) * 0.045 * amp;
        u.shield.visible = p.shield > 0;
        const pw = p.power || {};
        const powered = pw.damage > time ? 0xff3333 : pw.rapid > time ? 0xffd033 : pw.speed > time ? 0x33ddff : null;
        u.aura.visible = powered != null;
        if (powered != null) { u.aura.material.color.setHex(powered); u.aura.rotation.y += dt * 3; }
        const prot = p.protectUntil > time;
        u.bodyMat.emissive.setHex(prot ? 0xffffff : 0x000000);
        u.bodyMat.emissiveIntensity = prot ? 0.25 + 0.2 * Math.sin(time * 20) : 0;
      } else {
        if (a.deadT === 0) {
          // killed in the air: the body drops, and an open parachute detaches and drifts down on its own
          a.fallY = o.position.y; a.fallV = 0;
          const gy = state.world ? state.world.groundBelow(p.x, o.position.y + 0.5, p.z) : p.y;
          a.falling = o.position.y > gy + 1.5;
          if (a.chute && a.chuteOpen > 0.2) {
            const c = a.chute; c.updateWorldMatrix(true, false);
            const wp = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld);
            o.remove(c); c.position.copy(wp); c.rotation.set(0, o.rotation.y, 0.2); this.scene.add(c);
            (this.looseChutes ||= []).push({ c, t: 0, ground: state.world ? state.world.groundBelow(wp.x, wp.y, wp.z) : 0 });
            a.chute = null; a.chuteOpen = 0;
          }
        }
        a.deadT += dt;
        const k = Math.min(1, a.deadT / 0.45);
        o.rotation.x = -k * Math.PI / 2 * 0.95;
        if (a.falling) {
          const gy = state.world ? state.world.groundBelow(p.x, a.fallY + 0.5, p.z) : p.y;
          a.fallV += 24 * dt; a.fallY = Math.max(gy, a.fallY - a.fallV * dt);
          o.position.set(p.x, a.fallY + 0.25, p.z);
          o.rotation.z += dt * 3;                       // tumbling
          if (a.fallY <= gy + 0.01) { a.falling = false; a.deadT = Math.min(a.deadT, 0.5); o.rotation.z = 0; }
        } else if (p.alive) o.position.set(p.x, p.y + k * 0.25, p.z); else o.position.y = (a.fallY != null && a.fallY < p.y - 1 ? a.fallY : p.y) + k * 0.25;
        o.visible = a.falling || a.deadT < 3 || !!this.keepCorpses;
        o.userData.shield.visible = false; o.userData.aura.visible = false;
      }
      if (this.hideIds && this.hideIds.has(p.id)) o.visible = false;   // boarded the extraction heli
      a.lastX = p.x; a.lastZ = p.z;
      if (a.muzzleT > 0) { a.muzzleT -= dt; if (a.muzzleT <= 0 && a.flash) a.flash.visible = false; }
    }
    for (const [id, a] of this.avatars) if (!seen.has(id)) { this.scene.remove(a.obj); if (a.ghost) this.scene.remove(a.ghost); this.avatars.delete(id); }
    // x-ray: enemies glow through walls while the local player's x-ray is running
    const viewer = this.views[0] && state.players.get(this.views[0].pid);
    const xray = !!(viewer && viewer.alive && viewer.xrayUntil > time);
    for (const [id, a] of this.avatars) {
      const p = state.players.get(id);
      const on = xray && p && p.alive && p.team !== viewer.team && Math.hypot(p.x - viewer.x, p.z - viewer.z) < 70 && p.drop !== 'heli';
      a.ghost.visible = !!on;
      if (on) { a.ghost.position.copy(a.obj.position); a.ghost.rotation.y = a.obj.rotation.y; a.ghost.scale.y = p.crouch ? 0.7 : 1; a.ghost.children[0].material.opacity = 0.45 + 0.2 * Math.sin(time * 8); }
    }

    // pickups
    if (state.pickups && this.pickupMeshes) {
      state.pickups.forEach((pk, i) => {
        const m = this.pickupMeshes[i]; if (!m) return;
        const u = m.userData;
        u.item.visible = pk.active;
        if (pk.dropped) m.visible = pk.active;   // dropped items vanish completely once taken/expired
        u.item.rotation.y = time * 1.5;
        u.item.position.y = 0.9 + Math.sin(time * 2 + i) * 0.08;
        u.ring.material.color.setHex(pk.active ? (pk.kind === 'health' ? 0x44ff88 : pk.kind === 'power' ? ({ damage: 0xff3b3b, speed: 0x3bd8ff, health: 0x3bff7a }[pk.p]) : pk.kind === 'drop' ? 0xffffff : 0xffc040) : 0x444444);
      });
    }

    this.updateEnts(state, dt);
    for (const fire of this.fires || []) {
      if (!fire.fx.visible) continue;
      for (const f of fire.flames) { const k = 0.75 + Math.sin(time * 11 + f.ph) * 0.18 + Math.sin(time * 23 + f.ph * 2) * 0.1; f.s.scale.setScalar((fire.big ? 1.6 : 1.1) * k); f.s.material.opacity = 0.75 + 0.25 * Math.sin(time * 17 + f.ph); }
      for (const sm of fire.smoke) {
        sm.t = (sm.t + dt * 0.12) % 1;
        sm.s.position.set(Math.sin(sm.t * 6 + fire.x) * sm.t * 1.5, 1 + sm.t * (fire.big ? 14 : 8), Math.cos(sm.t * 5) * sm.t);
        sm.s.scale.setScalar(1.2 + sm.t * (fire.big ? 6 : 4)); sm.s.material.opacity = 0.3 * (1 - sm.t) * Math.min(1, sm.t * 6);
      }
    }
    for (const b of this.booms) if (b.life > 0) {
      b.t += dt; const k = b.t / b.life;
      if (k >= 1) { b.life = 0; b.f.visible = b.sm.visible = b.ring.visible = false; continue; }
      b.f.scale.setScalar(b.r * (0.6 + k * 1.4)); b.f.material.opacity = Math.max(0, 1 - k * 2.2);
      b.sm.scale.setScalar(b.r * (0.8 + k * 1.8)); b.sm.position.y = b.y + k * b.r * 0.8; b.sm.material.opacity = Math.max(0, 0.7 * (1 - k));
      b.ring.scale.setScalar(b.r * (0.3 + k * 2.2)); b.ring.material.opacity = Math.max(0, 0.8 * (1 - k * 3));
    }
    this.shake *= Math.exp(-dt * 6);
    if (this.looseChutes) {
      for (const lc of this.looseChutes) {
        lc.t += dt;
        const c = lc.c;
        if (c.position.y > lc.ground + 0.3) { c.position.y -= dt * 3.2; c.position.x += Math.sin(lc.t * 1.3) * dt * 0.8; c.rotation.z = 0.25 + Math.sin(lc.t * 1.7) * 0.15; c.rotation.y += dt * 0.3; }
        else { lc.down = (lc.down || 0) + dt; c.scale.y = Math.max(0.05, 1 - lc.down * 0.8); }
      }
      for (const lc of this.looseChutes) if ((lc.down || 0) > 3 || lc.t > 40) this.scene.remove(lc.c);
      this.looseChutes = this.looseChutes.filter(lc => !((lc.down || 0) > 3 || lc.t > 40));
    }
    // effects
    for (const t of this.tracers) if (t.life > 0) {
      t.life -= dt; t.m.material.opacity = Math.max(0, t.life / 0.07) * 0.9;
      if (t.life <= 0) t.m.visible = false;
    }
    for (const s of this.sparks) if (s.life > 0) {
      s.life -= dt; const k = s.life / s.max;
      s.s.material.opacity = k; s.s.scale.setScalar(s.base * (1.6 - k * 0.6));
      if (s.life <= 0) s.s.visible = false;
    }

    // cameras + viewmodels
    for (const v of this.views) {
      const p = state.players.get(v.pid);
      if (!p) continue;
      this.updateView(v, p, state, dt);
    }
  }

  updateView(v, p, state, dt) {
    const time = state.time;
    const cam = v.cam;
    const w = wid(p);
    if (p.alive) {
      v.deathT = 0;
      const ip = interp(p, state.alpha ?? 1);
      const eyeY = ip.y + (p.crouch ? CROUCH_EYE : EYE_H);
      // jeep/tank driving is first person (wheel in one hand, gun in the other); cinematic runs + boats use the chase cam
      const fpDrive = !!(p.ride && p.ride.phase === 'drive' && p.ride.kind !== 'boat');
      const chase = !!p.ride && !fpDrive;
      if (chase !== v.chase) { v.chase = chase; if (chase) cam.layers.enable(1 + v.i); else cam.layers.disable(1 + v.i); }
      // smooth small steps (stairs) only; airborne / falling / riding follows the eye exactly (no lag)
      if (v.camY == null || Math.abs(v.camY - eyeY) > 1.5 || p.drop || p.ride || !p.onGround) v.camY = eyeY;
      else v.camY += (eyeY - v.camY) * Math.min(1, dt * 14);
      cam.position.set(ip.x, v.camY, ip.z);
      v.fpDrive = fpDrive;
      if (fpDrive) {
        const veh = this.vehicleNear(state, p);
        if (veh) {
          const SEAT = { J: [-0.45, 0.6, 0.25], T: [0.5, 1.75, 0.55] }[veh.kind] || [0, 0.6, 0];
          const vy = veh.obj.rotation.y, c = Math.cos(vy), s = Math.sin(vy);
          cam.position.set(veh.obj.position.x + SEAT[0] * c + SEAT[2] * s, veh.obj.position.y + SEAT[1] + 1.22, veh.obj.position.z - SEAT[0] * s + SEAT[2] * c);
          // steering wheel follows how fast the vehicle is turning
          const yr = v.lastVehYaw == null ? 0 : Math.atan2(Math.sin(vy - v.lastVehYaw), Math.cos(vy - v.lastVehYaw)) / Math.max(dt, 1e-3);
          v.lastVehYaw = vy;
          v.steer = (v.steer || 0) + (Math.max(-2.2, Math.min(2.2, yr * 1.4)) - (v.steer || 0)) * Math.min(1, dt * 8);
        }
      } else v.lastVehYaw = null;
      if (chase) {
        // orbit camera behind the vehicle, following your mouse look
        const dist = p.ride.kind === 'tank' ? 10 : 7.5, pitch = Math.min(0.5, p.pitch) - 0.28;
        const back = new THREE.Vector3(Math.sin(p.yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(p.yaw) * Math.cos(pitch));
        const head = new THREE.Vector3(ip.x, v.camY + 0.6, ip.z);
        let camDist = dist;
        if (state.world) { const r = state.world.raycast(head.x, head.y, head.z, back.x, back.y, back.z, dist); if (r.hit) camDist = Math.max(1.2, r.t - 0.6); }   // pull in under roofs / against walls
        const want = head.clone().addScaledVector(back, camDist).add(new THREE.Vector3(0, camDist < dist ? 0 : 0.6, 0));
        v.chasePos = v.chasePos ? v.chasePos.lerp(want, Math.min(1, dt * 8)) : want.clone();
        cam.position.copy(v.chasePos);
        // cinematic: until the vehicle clears the tunnel mouth, watch it come out of the dark from inside the arena
        const r = p.ride;
        if (r.phase === 'auto' && r.path && r.mouth != null && r.path[r.mouth]) {
          const mo = r.path[r.mouth], nx = r.path[Math.min(r.mouth + 6, r.path.length - 1)];
          let ix = nx[0] - mo[0], iz = nx[2] - mo[2]; const il = Math.hypot(ix, iz) || 1; ix /= il; iz /= il;
          const proj = (ip.x - mo[0]) * ix + (ip.z - mo[2]) * iz;
          if (proj < 6) {
            const cp = new THREE.Vector3(mo[0] + ix * 11 - iz * 3.5, mo[1] + 2.4, mo[2] + iz * 11 + ix * 3.5);
            cam.position.copy(cp); v.chasePos = cp.clone();
            cam.lookAt(ip.x, v.camY - 0.6, ip.z);
            v.cineLook = true;
          } else v.cineLook = false;
        } else v.cineLook = false;
      }
      v.camKick *= Math.exp(-dt * 12);
      const sh = this.shake * 0.03 + (p.drop === 'heli' ? 0.004 : 0);
      if (!v.cineLook) cam.rotation.set(p.pitch + v.camKick + (Math.random() - 0.5) * sh, p.yaw + (Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
    } else {
      v.deathT += dt;
      const k = Math.min(1, v.deathT / 1.2);
      cam.position.set(p.x, p.y + EYE_H + k * 3, p.z);
      const killer = p.killedBy && state.players.get(p.killedBy);
      if (killer && killer.alive) {
        const tmp = new THREE.Vector3(killer.x, killer.y + 1.2, killer.z);
        const m = new THREE.Matrix4().lookAt(cam.position, tmp, new THREE.Vector3(0, 1, 0));
        const q = new THREE.Quaternion().setFromRotationMatrix(m);
        cam.quaternion.slerp(q, Math.min(1, dt * 4));
      } else {
        cam.rotation.set(-0.5 * k, p.yaw, 0);
      }
    }
    const def = WEAPONS[w];
    const aiming = p.alive && p.zoom;
    const targetF = aiming ? (def.zoom || def.ads || 1) : 1;
    v.zoomF += (targetF - v.zoomF) * Math.min(1, dt * (targetF > v.zoomF ? 9 : 14));
    const fov = 75 / v.zoomF;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }

    // viewmodel
    const heldItem = p.alive && p._hb && p._hb.held && !p.ride ? p._hb.held : null;   // a gadget selected on the hotbar
    const vmKey = heldItem ? 'item:' + heldItem : w;
    if (v.gunId !== vmKey) {
      if (v.gun) v.vmRoot.remove(v.gun);
      if (heldItem) { v.gun = makeHeldItem(heldItem, ITEM_INFO[heldItem].icon, p.team); v.gun.traverse(o => { o.castShadow = false; }); }
      else { v.gun = makeGun(w); v.gun.traverse(o => { o.castShadow = false; }); v.gun.scale.setScalar(0.42); }
      v.vmRoot.add(v.gun); v.gunId = vmKey;
      v.swapT = 0.15;
    }
    // dual wield: mirrored second gun on the left
    if (p.dual && (!v.gun2 || v.gun2Id !== w)) {
      if (v.gun2) v.vmScene.remove(v.gun2);
      v.gun2 = makeGun(w); v.gun2.scale.setScalar(0.42); v.gun2Id = w; v.vmScene.add(v.gun2);
    }
    if (v.gun2) {
      v.gun2.visible = !!p.dual && p.alive;
      v.gun2.position.set(-0.19 + Math.sin(v.bobT + 1) * 0.01, -0.16 - v.swapT * 0.6, -0.36 + v.kick * 0.05);
      v.gun2.rotation.set(v.kick * 0.25, 0, 0);
    }
    if (!v.wheel) {
      const w = new THREE.Group();
      const dark = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.6 });
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.016, 8, 28), dark); w.add(rim);
      for (let i = 0; i < 3; i++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.014, 0.012), dark); sp.rotation.z = i * Math.PI * 2 / 3 + Math.PI / 2; sp.position.set(Math.cos(i * Math.PI * 2 / 3 + Math.PI / 2) * 0.08, Math.sin(i * Math.PI * 2 / 3 + Math.PI / 2) * 0.08, 0); w.add(sp); }
      w.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 12).rotateX(Math.PI / 2), dark));
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.05), new THREE.MeshStandardMaterial({ color: 0x2a2c24, roughness: 0.9 }));
      hand.position.set(-0.16, 0.04, 0.01); w.add(hand);
      v.vmScene.add(w); v.wheel = w;
    }
    v.wheel.visible = !!v.fpDrive && p.alive;
    if (v.fpDrive) { v.wheel.position.set(-0.17, -0.27, -0.42); v.wheel.rotation.set(-1.05, 0, -(v.steer || 0)); }
    // sniper scope hides the gun; other guns aim down sights
    v.vmRoot.visible = p.alive && !(def.zoom && v.zoomF > 2.2) && (!p.drop || p.drop === 'chute') && (!p.ride || !!v.fpDrive);
    v.ads = (v.ads || 0) + ((aiming ? 1 : 0) - (v.ads || 0)) * Math.min(1, dt * 12);   // sniper: rifle comes up to the eye before the scope view
    const speed = Math.hypot(p.vx || 0, p.vz || 0);
    v.bobT += dt * (p.onGround ? speed * 1.3 : 0);
    const bob = Math.min(1, speed / 7) * (1 - v.ads * 0.8);
    v.kick *= Math.exp(-dt * 14);
    v.swapT = Math.max(0, (v.swapT || 0) - dt);

    // reload animation: tilt + lower, magazine drops out and slides back in (shotgun: pump strokes)
    const ws = p.weapons ? p.weapons[p.cur] : null;
    const reloading = !!(ws && ws.reloadUntil > time && p.alive);
    let rt = 0;
    if (reloading) rt = Math.min(1, Math.max(0, 1 - (ws.reloadUntil - time) / def.reload));
    if (reloading && !v.wasReloading) sfx('reload');
    v.wasReloading = reloading;
    const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const env = reloading ? sm(0, 0.18, rt) * (1 - sm(0.82, 1, rt)) : 0;
    const u = v.gun.userData;
    if (u.mag) {
      u.mag.position.copy(u.magHome);
      u.mag.visible = true;
      if (reloading) {
        if (u.pump) u.mag.position.z += Math.max(0, Math.sin(rt * Math.PI * 8)) * 0.09 * env;
        else {
          const out = sm(0.2, 0.4, rt), back = sm(0.55, 0.75, rt);
          u.mag.position.y -= 0.45 * (out - back);
          u.mag.visible = !(out > 0.98 && back < 0.02);
        }
      }
    }
    v.spr = (v.spr || 0) + ((p.sprint && p.alive ? 1 : 0) - (v.spr || 0)) * Math.min(1, dt * 10);
    const ads = v.ads;
    // aiming: a reflex sight is centred on the aim point; iron sights sit just under it (the post never covers the target)
    const sightY = (u.sightY || 0.06) * 0.42 + (u.reflex ? 0 : 0.0035);
    const bx = 0.19 * (1 - ads), by = -0.16 * (1 - ads) - sightY * ads, bz = -0.36 - 0.03 * ads;
    v.vmRoot.position.set(
      bx + Math.sin(v.bobT) * 0.01 * bob + env * 0.03,
      by - Math.abs(Math.cos(v.bobT)) * 0.01 * bob - v.swapT * 0.6 - env * 0.05,
      bz + v.kick * (0.05 - ads * 0.02));
    v.vmRoot.rotation.set(v.kick * (0.25 - ads * 0.15) + env * 0.35 - v.spr * 0.45, env * 0.25 + v.spr * 0.6, env * 0.55 + v.spr * 0.25);
    v.vmRoot.position.y -= v.spr * 0.05;
    if (v.fpDrive) { v.vmRoot.position.x += 0.07; v.vmRoot.position.y -= 0.03; v.vmRoot.rotation.z -= 0.12; }   // one-handed while driving
    if (this.cine && this.cine.pos) { cam.position.copy(this.cine.pos); cam.lookAt(this.cine.look); v.vmRoot.visible = false; v.flash.visible = false; }
    else if (this.cine === null && this.cineBars) v.vmRoot.visible = false;
    if (v.flashT > 0) {
      v.flashT -= dt;
      v.flash.visible = v.flashT > 0 && v.vmRoot.visible;
      const mz = v.gun.userData.muzzle; mz.updateWorldMatrix(true, false);
      v.flash.position.setFromMatrixPosition(mz.matrixWorld);
      v.flash.material.rotation = Math.random() * 6;
    } else v.flash.visible = false;
  }

  // Called for game events (both host and client).
  onShot(ev, state) {
    const shooter = state.players.get(ev.s);
    const view = this.views.find(v => v.pid === ev.s);
    let ox = ev.o[0], oy = ev.o[1], oz = ev.o[2];
    if (ev.src === 'drone') { /* drone shots start at the drone */ }
    else if (view) {
      const def = WEAPONS[ev.w];
      view.kick = 1; view.camKick += def ? def.recoil : 0.02; view.flashT = 0.05;
      // start tracer slightly in front/right of the eye so it reads as coming from the gun
      const c = view.cam;
      if (view.gun && view.vmRoot.visible) {
        const mz = view.gun.userData.muzzle; mz.updateWorldMatrix(true, false);
        const m = new THREE.Vector3().setFromMatrixPosition(mz.matrixWorld); // camera space of vmCam
        const f = Math.tan(THREE.MathUtils.degToRad(c.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(view.vmCam.fov / 2));
        m.x *= f; m.y *= f;
        c.updateMatrixWorld(); m.applyMatrix4(c.matrixWorld);
        ox = m.x; oy = m.y; oz = m.z;
      } else {
        const fwd = new THREE.Vector3(0, -0.08, -1).applyQuaternion(c.quaternion);
        ox = c.position.x + fwd.x * 0.6; oy = c.position.y + fwd.y * 0.6; oz = c.position.z + fwd.z * 0.6;
      }
    } else if (shooter && !ev.src) {
      const a = this.avatars.get(ev.s);
      if (a && a.obj.userData.gun) {
        const mz = a.obj.userData.gun.userData.muzzle; mz.updateWorldMatrix(true, false);
        const wp = new THREE.Vector3().setFromMatrixPosition(mz.matrixWorld);
        ox = wp.x; oy = wp.y; oz = wp.z;
        if (!a.flash) {
          a.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
          a.flash.scale.setScalar(0.6); this.scene.add(a.flash);
        }
        a.flash.position.copy(wp); a.flash.visible = true; a.muzzleT = 0.05; a.kick = 1;
      }
    }
    const pellets = ev.e;
    const step = pellets.length > 4 ? 2 : 1;
    for (let i = 0; i < pellets.length; i += step) {
      const e = pellets[i];
      this.tracer(ox, oy, oz, e[0], e[1], e[2], ev.w);
    }
    for (const e of pellets) {
      if (e[3] === 1) this.spark(e[0], e[1], e[2], this.sparkTex, 0.35, 0.18);
      else if (e[3] === 2) this.spark(e[0], e[1], e[2], this.bloodTex, 0.55, 0.3);
    }
  }

  tracer(ox, oy, oz, ex, ey, ez, w) {
    const t = this.tracers[this.trIdx++ % this.tracers.length];
    const len = Math.hypot(ex - ox, ey - oy, ez - oz);
    if (len < 0.5) return;
    t.m.position.set(ox, oy, oz);
    t.m.lookAt(ex, ey, ez);
    const thick = w === 'sniper' ? 0.04 : 0.018;
    t.m.scale.set(thick, thick, len);
    t.m.material.color.setHex(w === 'sniper' ? 0xbfe8ff : 0xffe9a0);
    t.m.visible = true; t.life = w === 'sniper' ? 0.25 : 0.07;
  }

  spark(x, y, z, tex, size, life) {
    const s = this.sparks[this.spIdx++ % this.sparks.length];
    s.s.material.map = tex; s.s.position.set(x, y, z); s.base = size; s.s.scale.setScalar(size);
    s.s.visible = true; s.life = s.max = life;
  }

  // ---------------------------------------------------------------- tech entities / explosions / emotes
  updateEnts(state, dt) {
    const ents = state.ents || [];
    const seen = new Set();
    const t = state.time;
    for (const e of ents) {
      const [kind, id, x, y, z, yaw, team] = e;
      seen.add(id);
      let m = this.entMeshes.get(id);
      if (!m) {
        const obj = kind === 'S' ? makeShell() : kind === 'g' ? makeGrenade() : kind === 'c' ? makeCamera(team) : kind === 'd' ? makeDrone(team) : kind === 'h' ? makeHeli(team)
          : kind === 'J' ? makeJeep(team) : kind === 'T' ? makeTank(team) : kind === 'B' ? makeBoat(team) : makeJet(team);
        obj.position.set(x, y, z); obj.rotation.y = yaw;
        this.scene.add(obj);
        m = { obj, kind, tx: x, ty: y, tz: z, tyaw: yaw };
        this.entMeshes.set(id, m);
        if (kind === 'j') sfx('jet');
        if (kind === 'h') sfx('chopper', this.audioAt(x, z, state));
        if (kind === 'J' || kind === 'T' || kind === 'B') sfx(kind === 'J' ? 'jeep' : kind === 'T' ? 'tank' : 'boat', this.audioAt(x, z, state));
        if (kind === 'd') sfx('drone', this.audioAt(x, z, state));
      }
      m.tx = x; m.ty = y; m.tz = z; m.tyaw = yaw;
      const o = m.obj;
      const exact = kind === 'S' ? { x, y, z, yaw } : state.entPose ? state.entPose(kind, id) : null;   // shells: fast, no smoothing
      if (exact) { o.position.set(exact.x, exact.y, exact.z); o.rotation.y = exact.yaw; }   // locally computed: no smoothing lag
      else {
        const k = Math.min(1, dt * (kind === 'j' ? 8 : 12));
        o.position.x += (x - o.position.x) * k; o.position.y += (y - o.position.y) * k; o.position.z += (z - o.position.z) * k;
        let dy = yaw - o.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); o.rotation.y += dy * k;
      }
      const u = o.userData;
      if (kind === 'S') {
        o.rotation.set(e[7] || 0, yaw, 0, 'YXZ');
        m.trailT = (m.trailT || 0) - dt;
        if (m.trailT <= 0) { m.trailT = 0.012; this.spark(o.position.x, o.position.y, o.position.z, this.fireTex, 0.7, 0.35); }
      }
      if (kind === 'g') u.led.visible = Math.sin(t * 20) > 0;
      if (kind === 'c') u.led.visible = Math.sin(t * 6) > 0;
      if (kind === 'd') { for (const r of u.rotors) r.rotation.y += dt * 40; }
      if (kind === 'j') {
        o.rotation.z = Math.sin(t * 1.5) * 0.08;
        // vapour trail behind the jet
        m.trailT = (m.trailT || 0) - dt;
        if (m.trailT <= 0) { m.trailT = 0.03; const bx = Math.sin(o.rotation.y) * 9, bz = Math.cos(o.rotation.y) * 9; this.spark(o.position.x + bx, o.position.y, o.position.z + bz, this.smokeTex, 2.2, 1.6); }
        const near = this.audioAt(o.position.x, o.position.z, state); if (near.dist < 40) this.shake = Math.max(this.shake, 0.35);
      }
      // a vehicle you're NOT driving never sweeps through your camera (e.g. the empty boat bobbing right next to you
      // after you bail in a canal: its hull crossing the near plane flashed big black shapes on mobile)
      if ((kind === 'J' || kind === 'T' || kind === 'B') && !exact && !this.views.some(vw => { const q = state.players.get(vw.pid); return q && q.ride && (q.ride.id === id || q.ride.v === id); })) {
        let near = false;
        for (const vw of this.views) { const c = vw.cam.position; if ((c.x - o.position.x) ** 2 + (c.z - o.position.z) ** 2 < 3.2 * 3.2 && Math.abs(c.y - o.position.y) < 4) near = true; }
        o.visible = !near;
      }
      if ((kind === 'J' || kind === 'T' || kind === 'B') && u.turret) {
        let tdy = (e[7] || 0) - u.turret.rotation.y; tdy = Math.atan2(Math.sin(tdy), Math.cos(tdy)); u.turret.rotation.y += tdy * Math.min(1, dt * 5);
        if (kind === 'B') { o.rotation.z = Math.sin(t * 2.3) * 0.04; o.rotation.x = Math.sin(t * 1.7) * 0.03; o.position.y += Math.sin(t * 2) * 0.004; }
        if (kind === 'J') o.position.y += Math.sin(t * 25) * 0.004;
      }
      if (kind === 'h') { const ro = e[7] ? 0.32 : -Math.PI / 2; u.ramp.rotation.x += (ro - u.ramp.rotation.x) * Math.min(1, dt * 3); u.lamp.material.color.setHex(e[7] ? 0x20ff40 : 0xff3020);
        u.rotor.rotation.y += dt * 28; u.tail.rotation.x += dt * 40; o.rotation.x = Math.max(0, Math.min(0.3, (y - (m.baseY ??= y)) * 0.05)); o.rotation.z = Math.sin(t * 0.9) * 0.04; }
    }
    for (const [id, m] of this.entMeshes) if (!seen.has(id)) { this.scene.remove(m.obj); this.entMeshes.delete(id); }
    // stunts: tanks flatten the wrecked cars, jeeps race out under fire, boats splash down after the ramp jump
    for (const m of this.entMeshes.values()) {
      const o = m.obj;
      const spd = m.px == null ? 0 : Math.hypot(o.position.x - m.px, o.position.z - m.pz) / Math.max(dt, 1e-3);
      if (m.kind === 'T') for (const c of this.crushables) {
        if (c.crushedAt < 0 && Math.hypot(c.x - o.position.x, c.z - o.position.z) < 3) {
          c.crushedAt = t; c.obj.scale.y = 0.22; c.obj.rotation.z = (Math.random() - 0.5) * 0.3;
          this.dust(c.x, 0.2, c.z); this.dust(c.x + 1, 0.2, c.z - 1);
          sfx('boom', { w: 'crush', ...this.audioAt(c.x, c.z, state) }); this.shake = Math.max(this.shake, 0.5);
        }
      }
      if (m.kind === 'J' && spd > 10 && this.crushables.some(c => Math.hypot(c.x - o.position.x, c.z - o.position.z) < 30)) {
        m.fireT = (m.fireT || 0) - dt;
        if (m.fireT <= 0) {
          m.fireT = 0.07 + Math.random() * 0.08;
          const a = Math.random() * Math.PI * 2, miss = 1.5 + Math.random() * 2.5;
          const tx = o.position.x + Math.cos(a) * miss, tz = o.position.z + Math.sin(a) * miss, ty = o.position.y + Math.random() * 1.5;
          const fx = -Math.sin(o.rotation.y), fz = -Math.cos(o.rotation.y);
          this.tracer(tx + fx * 45 + (Math.random() - 0.5) * 10, ty + 3 + Math.random() * 3, tz + fz * 45 + (Math.random() - 0.5) * 10, tx, ty, tz, 'rifle');
          this.spark(tx, Math.max(0.1, ty - 1.2), tz, this.sparkTex, 0.35, 0.2);
          if (Math.random() < 0.15) sfx('shot', { w: 'rifle', ...this.audioAt(tx + fx * 45, tz + fz * 45, state) });
        }
      }
      if (m.kind === 'B' && this.waterY != null) {
        if (o.position.y > this.waterY + 1.2) m.air = true;
        else if (m.air && o.position.y < this.waterY + 0.3) { m.air = false; for (let i = 0; i < 10; i++) this.spark(o.position.x + (Math.random() - 0.5) * 3, this.waterY + Math.random() * 1.5, o.position.z + (Math.random() - 0.5) * 3, this.smokeTex, 1.2, 0.8); sfx('land', this.audioAt(o.position.x, o.position.z, state)); }
      }
      m.px = o.position.x; m.pz = o.position.z;
    }
    for (const c of this.crushables || []) if (c.crushedAt >= 0 && t - c.crushedAt > 30) { c.crushedAt = -1; c.obj.scale.y = 1; c.obj.rotation.z = 0; }
  }

  // World point under the crosshair of view i (used so vehicle guns hit what the third-person camera aims at).
  crosshairTarget(world, i = 0) {
    const v = this.views[i]; if (!v || !world) return null;
    const c = v.cam, o = c.position, d = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion);
    const r = world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, 450);
    return [o.x + d.x * r.t, o.y + d.y * r.t, o.z + d.z * r.t];
  }

  // the vehicle entity a rider is sitting in (nearest jeep/tank/boat within a few metres)
  vehicleNear(state, p) {
    let best = null, bd = 4;
    for (const m of this.entMeshes.values()) {
      if (m.kind !== 'J' && m.kind !== 'T' && m.kind !== 'B') continue;
      const d = Math.hypot(m.obj.position.x - p.x, m.obj.position.z - p.z);
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  }

  audioAt(x, z, state) {
    let best = null, bd = 1e9;
    for (const v of this.views) { const p = state.players.get(v.pid); if (p) { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; } } }
    if (!best) return { dist: 0, pan: 0 };
    const ang = Math.atan2(-(x - best.x), -(z - best.z)) - best.yaw;
    return { dist: bd, pan: -Math.sin(ang) * 0.8 };
  }

  dust(x, y, z) { for (let i = 0; i < 8; i++) this.spark(x + (Math.random() - 0.5) * 1.6, y + 0.2 + Math.random() * 0.4, z + (Math.random() - 0.5) * 1.6, this.smokeTex, 0.9, 0.6); }

  explosion(ev, state) {
    const big = ev.w === 'airstrike' ? 1.6 : ev.w === 'grenade' ? 1 : 0.5;
    const r = (ev.r || 5) * 0.55 * (ev.small ? 0.5 : 1) * (big > 1 ? 1.2 : 1);
    for (let i = 0; i < (ev.small ? 1 : 2); i++) {
      const b = this.booms[this.boomIdx++ % this.booms.length];
      const jx = i ? (Math.random() - 0.5) * r : 0, jz = i ? (Math.random() - 0.5) * r : 0;
      b.f.position.set(ev.x + jx, ev.y + 0.6, ev.z + jz); b.sm.position.set(ev.x + jx, ev.y + 0.8, ev.z + jz); b.ring.position.set(ev.x, ev.y + 0.05, ev.z);
      b.y = ev.y + 0.8; b.r = r * (i ? 0.7 : 1); b.t = 0; b.life = 1.4;
      b.f.visible = b.sm.visible = true; b.ring.visible = !ev.small;
    }
    for (let i = 0; i < 6; i++) this.spark(ev.x + (Math.random() - 0.5) * r, ev.y + Math.random() * r * 0.6, ev.z + (Math.random() - 0.5) * r, this.sparkTex, 0.5, 0.4);
    // screen shake by distance to the nearest local view
    let best = 1e9;
    for (const v of this.views) { const p = state.players.get(v.pid); if (p) best = Math.min(best, Math.hypot(p.x - ev.x, p.z - ev.z)); }
    this.shake = Math.max(this.shake, Math.max(0, 1 - best / (ev.r * 6)) * (ev.small ? 0.4 : 1.6));
    return best;
  }

  nukeFlash() {
    this.shake = 4;
    const half = this.map.size / 2;
    for (let i = 0; i < 14; i++) this.explosion({ x: (Math.random() - 0.5) * half * 1.6, y: 0, z: (Math.random() - 0.5) * half * 1.6, r: 14, w: 'airstrike' }, { players: new Map() });
  }

  emote(id, e) {
    const a = this.avatars.get(id);
    if (!a) return;
    a.emote = { e, t: 3 };
    const icon = (EMOTES.find(x => x.id === e) || {}).icon || '❗';
    if (!a.bubble) { a.bubble = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false, transparent: true })); a.bubble.scale.set(0.9, 0.9, 1); a.bubble.position.y = 2.9; a.obj.add(a.bubble); }
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'); x.font = '96px system-ui, Apple Color Emoji, Segoe UI Emoji'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(icon, 64, 70);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    if (a.bubble.material.map) a.bubble.material.map.dispose();
    a.bubble.material.map = tex; a.bubble.material.needsUpdate = true; a.bubble.visible = true;
  }

  render() {
    const r = this.r;
    r.setScissorTest(false);
    r.clear();
    if (!this.scene) return;
    this.cullAndShadow();
    r.setScissorTest(true);
    for (const v of this.views) {
      const [x, y, w, h] = v.rect;
      const px = Math.floor(x * this.w), py = Math.floor(y * this.h), pw = Math.ceil(w * this.w), ph = Math.ceil(h * this.h);
      r.setViewport(px, py, pw, ph); r.setScissor(px, py, pw, ph);
      r.render(this.scene, v.cam);
      if (v.vmRoot.visible) { r.clearDepth(); r.render(v.vmScene, v.vmCam); }
    }
    r.setScissorTest(false);
  }

  // Streaming: hide chunks/decor/fires beyond the fog for every view, and centre the sun's shadow box on the
  // (first) camera, snapped to shadow texels so shadows don't shimmer as you move.
  cullAndShadow() {
    if (!this.chunks || !this.views.length) return;
    const cams = this.views.map(v => v.cam.position), D = this.drawDist;
    const near = (x, z, r, d = D) => cams.some(c => (c.x - x) ** 2 + (c.z - z) ** 2 < (d + r) ** 2);
    for (const ch of this.chunks) ch.obj.visible = near(ch.x, ch.z, ch.r);
    for (const f of this.fires || []) f.fx.visible = near(f.x, f.z, 0, Math.min(D, 160));
    if (this.sun && this.map.size > 200) {
      const c = cams[0], half = this.sun.shadow.camera.right, texel = (2 * half) / this.shadowSize;
      const cx = Math.round(c.x / texel) * texel, cz = Math.round(c.z / texel) * texel;
      this.sun.target.position.set(cx, 0, cz);
      this.sun.position.set(cx + this.sunDir.x * 160, this.sunDir.y * 160, cz + this.sunDir.z * 160);
      this.sun.target.updateMatrixWorld();
    }
  }

  // project a world point into a view's normalized screen coords (for HUD hit indicators)
  viewOf(pid) { return this.views.find(v => v.pid === pid); }
}

// ------------------------------------------------------------ box geometry with world-space UVs + fake AO
const FACES = [
  // normal, u-axis, v-axis, corner function
  { n: [1, 0, 0], c: (b) => [[b.maxX, b.minY, b.maxZ], [b.maxX, b.minY, b.minZ], [b.maxX, b.maxY, b.minZ], [b.maxX, b.maxY, b.maxZ]], uv: (p) => [-p[2], p[1]] },
  { n: [-1, 0, 0], c: (b) => [[b.minX, b.minY, b.minZ], [b.minX, b.minY, b.maxZ], [b.minX, b.maxY, b.maxZ], [b.minX, b.maxY, b.minZ]], uv: (p) => [p[2], p[1]] },
  { n: [0, 1, 0], c: (b) => [[b.minX, b.maxY, b.maxZ], [b.maxX, b.maxY, b.maxZ], [b.maxX, b.maxY, b.minZ], [b.minX, b.maxY, b.minZ]], uv: (p) => [p[0], -p[2]] },
  { n: [0, -1, 0], c: (b) => [[b.minX, b.minY, b.minZ], [b.maxX, b.minY, b.minZ], [b.maxX, b.minY, b.maxZ], [b.minX, b.minY, b.maxZ]], uv: (p) => [p[0], p[2]] },
  { n: [0, 0, 1], c: (b) => [[b.minX, b.minY, b.maxZ], [b.maxX, b.minY, b.maxZ], [b.maxX, b.maxY, b.maxZ], [b.minX, b.maxY, b.maxZ]], uv: (p) => [p[0], p[1]] },
  { n: [0, 0, -1], c: (b) => [[b.maxX, b.minY, b.minZ], [b.minX, b.minY, b.minZ], [b.minX, b.maxY, b.minZ], [b.maxX, b.maxY, b.minZ]], uv: (p) => [-p[0], p[1]] },
];
const tmpColor = new THREE.Color();

function skyTexture(th) {
  const W = 2048, H = 1024;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const css = h => '#' + new THREE.Color(h).getHexString();
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, css(th.skyTop)); g.addColorStop(0.42, css(th.skyBottom)); g.addColorStop(0.5, css(th.fog)); g.addColorStop(1, css(th.fog));
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (th.night) {
    for (let i = 0; i < 1400; i++) {
      x.fillStyle = `rgba(255,255,255,${0.2 + Math.random() * 0.6})`;
      x.fillRect(Math.random() * W, Math.random() * H * 0.45, 1, 1);
    }
  }
  // sun / moon: direction -> equirect coords
  const d = new THREE.Vector3(...th.sunDir).normalize();
  const u = 0.5 + Math.atan2(d.x, -d.z) / (2 * Math.PI), v = 0.5 - Math.asin(d.y) / Math.PI;
  const sx = ((u % 1) + 1) % 1 * W, sy = v * H;
  const sg = x.createRadialGradient(sx, sy, 0, sx, sy, th.night ? 60 : 180);
  const sc = new THREE.Color(th.sun);
  const rgb = `${sc.r * 255 | 0},${sc.g * 255 | 0},${sc.b * 255 | 0}`;
  sg.addColorStop(0, `rgba(255,255,255,1)`); sg.addColorStop(0.06, `rgba(${rgb},0.95)`); sg.addColorStop(0.2, `rgba(${rgb},0.3)`); sg.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = sg; x.fillRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function addBox(g, b0, d, e = 0) {
  const b = e ? { minX: b0.minX - e, maxX: b0.maxX + e, minY: b0.minY - (b0.minY <= -3.9 ? 0 : e), maxY: b0.maxY + e, minZ: b0.minZ - e, maxZ: b0.maxZ + e, ground: b0.ground } : b0;
  tmpColor.set(b0.tint ?? d.tint);
  const cr = tmpColor.r, cg = tmpColor.g, cb = tmpColor.b;
  const local = d.scale === 0;
  for (const f of FACES) {
    if (f.n[1] === -1 && b.minY <= -3.9) continue; // bottoms on the ground are never seen
    const corners = f.c(b);
    const base = g.pos.length / 3;
    corners.forEach((p, k) => {
      g.pos.push(p[0], p[1], p[2]);
      g.nor.push(f.n[0], f.n[1], f.n[2]);
      let u, v;
      if (local) { u = k === 1 || k === 2 ? 1 : 0; v = k >= 2 ? 1 : 0; }
      else { const t = f.uv(p); u = t[0] / d.scale; v = t[1] / d.scale; }
      g.uv.push(u, v);
      // fake ambient occlusion: darken the bottom of vertical faces, slightly darken undersides
      let ao = 1;
      if (f.n[1] === 0 && p[1] === b.minY) ao = b.ground ? 0.85 : 0.6;
      if (f.n[1] === -1) ao = 0.8;
      if (d.basic) ao = 1;
      g.col.push(cr * ao, cg * ao, cb * ao);
    });
    g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}
