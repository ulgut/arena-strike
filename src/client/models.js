// Low-poly procedural models: soldiers, guns, pickups.
import { WEAPONS } from '../sim/weapons.js';
import * as THREE from 'three';
import { TEAMS } from '../sim/constants.js';

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const matCache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.1, ...opts }));
  return matCache.get(key);
}

function mesh(geo, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}

// ---------------------------------------------------------------- guns
// Gun models point down -Z. userData.muzzle = Object3D at barrel tip.
export function makeGun(id) {
  const g = new THREE.Group();
  const dark = mat(0x2b2f36, { metalness: 0.6, roughness: 0.4 });
  const mid = mat(0x454b55, { metalness: 0.5, roughness: 0.5 });
  const accent = mat(0x6b7f4a);
  const wood = mat(0x7a4a22, { roughness: 0.8 });
  let muzzleZ = -0.5, mag = null, sightY = 0.05;
  const M = o => (mag = o);
  switch (id) {
    case 'pistol':
      g.add(mesh(box(0.05, 0.07, 0.2), dark, 0, 0, -0.06));
      g.add(M(mesh(box(0.045, 0.12, 0.06), mid, 0, -0.08, 0.01)));
      g.add(mesh(box(0.012, 0.02, 0.012), dark, 0, 0.045, -0.15));
      sightY = 0.055; muzzleZ = -0.17; break;
    case 'smg':
      g.add(mesh(box(0.06, 0.09, 0.36), dark, 0, 0, -0.12));
      g.add(M(mesh(box(0.04, 0.2, 0.05), mid, 0, -0.13, -0.14)));
      g.add(mesh(box(0.045, 0.1, 0.05), mid, 0, -0.08, 0.02));
      g.add(mesh(box(0.03, 0.03, 0.12), dark, 0, 0.01, -0.36));
      g.add(mesh(box(0.03, 0.04, 0.05), accent, 0, 0.065, -0.06));
      sightY = 0.085; muzzleZ = -0.43; break;
    case 'shotgun':
      g.add(mesh(box(0.065, 0.09, 0.5), dark, 0, 0, -0.18));
      g.add(mesh(box(0.05, 0.05, 0.42), mid, 0, -0.065, -0.3));
      g.add(M(mesh(box(0.07, 0.06, 0.18), wood, 0, -0.065, -0.3)));
      g.add(mesh(box(0.06, 0.13, 0.2), wood, 0, -0.06, 0.12));
      g.add(mesh(box(0.012, 0.015, 0.012), mid, 0, 0.052, -0.42));
      sightY = 0.06; muzzleZ = -0.45; break;
    case 'sniper':
      g.add(mesh(box(0.06, 0.09, 0.55), dark, 0, 0, -0.15));
      g.add(mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.5, 8).rotateX(Math.PI / 2), dark, 0, 0.01, -0.65));
      g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 10).rotateX(Math.PI / 2), mid, 0, 0.09, -0.15));
      g.add(mesh(box(0.06, 0.12, 0.24), accent, 0, -0.04, 0.2));
      g.add(M(mesh(box(0.04, 0.12, 0.05), mid, 0, -0.1, 0.0)));
      sightY = 0.09; muzzleZ = -0.9; break;
    default: // rifle
      g.add(mesh(box(0.065, 0.1, 0.5), dark, 0, 0, -0.12));
      g.add(M(mesh(box(0.045, 0.16, 0.07), mid, 0, -0.12, -0.1)));
      g.add(mesh(box(0.05, 0.11, 0.05), mid, 0, -0.09, 0.04));
      g.add(mesh(box(0.055, 0.09, 0.2), accent, 0, -0.01, 0.2));
      g.add(mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.25, 8).rotateX(Math.PI / 2), dark, 0, 0.01, -0.48));
      g.add(mesh(box(0.035, 0.05, 0.08), dark, 0, 0.075, -0.1));
      // see-through reflex sight: an open frame + faint glass (the aim dot itself is drawn by the HUD at the exact centre)
      g.add(mesh(box(0.05, 0.005, 0.012), dark, 0, 0.1405, -0.13)); g.add(mesh(box(0.05, 0.005, 0.012), dark, 0, 0.0995, -0.13));
      g.add(mesh(box(0.005, 0.045, 0.012), dark, -0.0225, 0.12, -0.13)); g.add(mesh(box(0.005, 0.045, 0.012), dark, 0.0225, 0.12, -0.13));
      g.add(new THREE.Mesh(box(0.04, 0.036, 0.002), new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.12, depthWrite: false })).translateY(0.12).translateZ(-0.13));
      sightY = 0.12; g.userData.reflex = true;
      muzzleZ = -0.6;
  }
  const m = new THREE.Object3D();
  m.position.set(0, 0.01, muzzleZ);
  g.add(m);
  g.userData.muzzle = m;
  g.userData.mag = mag;
  g.userData.sightY = sightY;
  g.userData.magHome = mag ? mag.position.clone() : null;
  g.userData.pump = id === 'shotgun';
  return g;
}

// ---------------------------------------------------------------- soldier (military)
// Team-tinted woodland camo generated on a canvas (no image assets).
const camoCache = new Map();
function camoTexture(team) {
  if (camoCache.has(team)) return camoCache.get(team);
  const tc = new THREE.Color(TEAMS[team].color);
  const base = new THREE.Color(0x5b6142).lerp(tc, 0.18);
  const shades = [new THREE.Color(0x3f4a2c).lerp(tc, 0.15), new THREE.Color(0x7a6d4c).lerp(tc, 0.12), new THREE.Color(0x26291d), new THREE.Color(0x6f7a52).lerp(tc, 0.25)];
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#' + base.getHexString(); x.fillRect(0, 0, 128, 128);
  let seed = team * 977 + 13; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const sh of shades) {
    x.fillStyle = '#' + sh.getHexString();
    for (let i = 0; i < 9; i++) {
      x.beginPath();
      const cx = rnd() * 128, cy = rnd() * 128;
      for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2, r = 6 + rnd() * 12; x.lineTo(cx + Math.cos(a) * r * 1.6, cy + Math.sin(a) * r); }
      x.closePath(); x.fill();
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  camoCache.set(team, t);
  return t;
}

export function makeSoldier(team) {
  const tc = TEAMS[team].color;
  const camo = new THREE.MeshStandardMaterial({ map: camoTexture(team), roughness: 0.9 });
  const vestM = mat(new THREE.Color(0x3b3f2c).lerp(new THREE.Color(tc), 0.12).getHex(), { roughness: 0.85 });
  const gear = mat(0x2a2c24, { roughness: 0.9 });
  const boots = mat(0x1c1a17, { roughness: 0.7 });
  const skin = mat(0xb98a66);
  const teamM = mat(tc, { roughness: 0.5, emissive: tc, emissiveIntensity: 0.15 });
  const helmetM = mat(new THREE.Color(0x4d5236).lerp(new THREE.Color(tc), 0.1).getHex(), { roughness: 0.75 });
  const goggles = mat(0x111111, { emissive: 0x2a6b80, emissiveIntensity: 0.8, metalness: 0.6, roughness: 0.2 });

  const root = new THREE.Group();
  const hips = new THREE.Group(); hips.position.y = 0.92; root.add(hips);
  const legs = [];
  for (const sx of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(sx * 0.13, 0, 0); hips.add(leg);
    leg.add(mesh(box(0.21, 0.5, 0.23), camo, 0, -0.25, 0));             // thigh
    leg.add(mesh(box(0.22, 0.12, 0.08), gear, 0, -0.5, -0.11));         // knee pad
    leg.add(mesh(box(0.19, 0.36, 0.21), camo, 0, -0.66, 0));            // shin
    leg.add(mesh(box(0.21, 0.14, 0.32), boots, 0, -0.86, -0.05));       // boot
    if (sx > 0) leg.add(mesh(box(0.06, 0.18, 0.16), gear, 0.12, -0.28, 0)); // thigh holster
    legs.push(leg);
  }
  const torso = new THREE.Group(); torso.position.y = 0.92; root.add(torso);
  torso.add(mesh(box(0.54, 0.62, 0.3), camo, 0, 0.33, 0));             // shirt
  torso.add(mesh(box(0.5, 0.44, 0.36), vestM, 0, 0.38, 0));             // plate carrier
  for (const px of [-0.15, 0, 0.15]) torso.add(mesh(box(0.12, 0.14, 0.07), gear, px, 0.28, -0.21)); // mag pouches
  torso.add(mesh(box(0.14, 0.1, 0.03), teamM, 0.13, 0.52, -0.2));       // team patch
  torso.add(mesh(box(0.58, 0.08, 0.34), gear, 0, 0.05, 0));             // belt
  torso.add(mesh(box(0.38, 0.4, 0.16), gear, 0, 0.36, 0.25));           // backpack
  torso.add(mesh(box(0.12, 0.16, 0.08), mat(0x23251f), 0.12, 0.5, 0.34)); // radio
  const ant = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.55, 4), mat(0x111111), 0.15, 0.8, 0.34); torso.add(ant);
  const head = new THREE.Group(); head.position.y = 0.72; torso.add(head);
  head.add(mesh(box(0.24, 0.28, 0.25), skin, 0, -0.01, 0));
  head.add(mesh(box(0.25, 0.12, 0.26), gear, 0, -0.1, 0.0));            // balaclava / neck gaiter
  head.add(mesh(box(0.33, 0.15, 0.34), helmetM, 0, 0.13, 0.01));        // helmet
  head.add(mesh(box(0.35, 0.04, 0.36), helmetM, 0, 0.06, 0.01));        // helmet brim
  head.add(mesh(box(0.34, 0.035, 0.35), teamM, 0, 0.17, 0.01));         // helmet band (team)
  head.add(mesh(box(0.24, 0.07, 0.05), goggles, 0, 0.215, -0.15));      // goggles on helmet
  head.add(mesh(box(0.06, 0.06, 0.08), gear, 0, 0.17, -0.2));           // NVG mount
  // arms + gun (pitch with aim)
  const arms = new THREE.Group(); arms.position.set(0, 0.55, 0); torso.add(arms);
  arms.add(mesh(box(0.13, 0.13, 0.42), camo, 0.3, -0.06, -0.15));
  arms.add(mesh(box(0.13, 0.13, 0.42), camo, -0.2, -0.08, -0.22));
  arms.add(mesh(box(0.14, 0.06, 0.14), teamM, 0.3, -0.06, 0.02));       // armband
  arms.add(mesh(box(0.11, 0.11, 0.1), gear, 0.3, -0.06, -0.38));        // gloves
  arms.add(mesh(box(0.11, 0.11, 0.1), gear, -0.2, -0.08, -0.45));
  const gunHolder = new THREE.Group(); gunHolder.position.set(0.12, -0.05, -0.35); arms.add(gunHolder);
  const shield = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), new THREE.MeshBasicMaterial({ color: 0x55aaff, transparent: true, opacity: 0.18, depthWrite: false }));
  shield.position.y = 0.95; shield.visible = false; root.add(shield);
  const aura = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.75, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3333, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
  aura.position.y = 0.05; aura.visible = false; root.add(aura);

  const vc = mergeAll([...legs, torso, head, arms]);
  root.userData = { hips, legs, torso, arms, gunHolder, head, shield, aura, gunId: null, gun: null, bodyMat: vc || teamM };
  return root;
}

export function setSoldierGun(s, id) {
  const u = s.userData;
  if (u.gunId === id) return false;
  if (u.gun) u.gunHolder.remove(u.gun);
  u.gun = makeGun(id);
  mergeChildren(u.gun);
  u.gun.scale.setScalar(1.25);
  u.gunHolder.add(u.gun);
  u.gunId = id;
  return true;
}

// ---------------------------------------------------------------- pickups
export function makePickup(pk) {
  const g = new THREE.Group();
  const POWER = { damage: 0xff3b3b, speed: 0x3bd8ff, health: 0x3bff7a };
  const ringColor = pk.kind === 'health' ? 0x44ff88 : pk.kind === 'power' ? POWER[pk.p] : pk.kind === 'drop' ? 0xffffff : 0xffc040;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.12, 20), mat(0x30343a, { metalness: 0.6 }));
  base.position.y = 0.06; base.receiveShadow = true; g.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 6, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: ringColor }));
  ring.position.y = 0.13; g.add(ring);
  const item = new THREE.Group(); item.position.y = 0.9; g.add(item);
  if (pk.kind === 'power') {
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.35, 1), new THREE.MeshBasicMaterial({ color: ringColor, toneMapped: false }));
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), new THREE.MeshBasicMaterial({ color: ringColor, transparent: true, opacity: 0.25, wireframe: true, toneMapped: false }));
    item.add(core); item.add(shell);
  } else if (pk.kind === 'health') {
    item.add(mesh(box(0.5, 0.5, 0.5), mat(0xf4f4f4)));
    const red = mat(0xe02424, { emissive: 0x600000 });
    item.add(mesh(box(0.52, 0.14, 0.36), red)); item.add(mesh(box(0.52, 0.36, 0.14), red));
    item.add(mesh(box(0.14, 0.52, 0.36), red).rotateZ(Math.PI / 2));
  } else if (pk.kind === 'drop' && !WEAPONS[pk.item]) {
    // dropped gadget: grenade / medkit / a glowing crate for kill-streak gadgets
    if (pk.item === 'gren') { const gr = makeGrenade(); gr.scale.setScalar(2.2); item.add(gr); }
    else if (pk.item === 'med') { item.add(mesh(box(0.45, 0.32, 0.32), mat(0xf4f4f4))); const red = mat(0xe02424, { emissive: 0x600000 }); item.add(mesh(box(0.47, 0.1, 0.12), red)); item.add(mesh(box(0.12, 0.1, 0.34), red)); }
    else {
      const c = { uav: 0x3bd8ff, drone: 0x9b59d6, airstrike: 0xffd27a, nuke: 0x7cff4a }[pk.item] || 0xffffff;
      item.add(mesh(box(0.55, 0.4, 0.4), mat(0x3a3f48, { metalness: 0.5 })));
      item.add(mesh(box(0.57, 0.08, 0.42), new THREE.MeshBasicMaterial({ color: c, toneMapped: false })));
    }
  } else {
    const gun = makeGun(pk.kind === 'drop' ? pk.item : pk.w); gun.scale.setScalar(1.6); gun.rotation.y = Math.PI / 2; item.add(gun);
  }
  const glow = new THREE.PointLight(ringColor, 0, 0); void glow;
  mergeChildren(item.children[0] && item.children[0].isGroup ? item.children[0] : item);
  mergeChildren(item);
  g.position.set(pk.x, pk.y, pk.z);
  g.userData = { item, ring };
  return g;
}

// ---------------------------------------------------------------- held items (first-person, right hand)
// Whatever is selected on the hotbar is what you hold: gadgets get a small model in the gloved hand; devices
// (UAV tablet, x-ray, airstrike radio, nuke case) show the item's icon on their screen. Viewmodel scale (~1:1 metres).
const iconTexCache = new Map();
function iconTexture(icon, bg) {
  const key = icon + bg;
  if (iconTexCache.has(key)) return iconTexCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 128, 128);
  x.strokeStyle = '#ffffff55'; x.lineWidth = 6; x.strokeRect(6, 6, 116, 116);
  x.font = '84px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(icon, 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  iconTexCache.set(key, t);
  return t;
}
export function makeHeldItem(id, icon, team = 0) {
  const g = new THREE.Group();
  const glove = mat(0x2a2c24, { roughness: 0.9 });
  g.add(mesh(box(0.07, 0.06, 0.1), glove, 0, -0.05, 0.03));                       // the hand holding it
  let item;
  if (id === 'gren') { item = makeGrenade(); item.scale.setScalar(0.55); item.position.set(0, 0.02, -0.02); }
  else if (id === 'cam') { item = makeCamera(team); item.userData.head.children.at(-1).visible = false; item.scale.setScalar(0.4); item.position.set(0, 0.03, -0.04); }
  else if (id === 'drone') { item = makeDrone(team); item.scale.setScalar(0.32); item.position.set(0, 0.04, -0.06); }
  else if (id === 'med') {
    item = new THREE.Group();
    item.add(mesh(box(0.16, 0.1, 0.11), mat(0xf4f4f4)));
    const red = mat(0xe02424, { emissive: 0x600000 });
    item.add(mesh(box(0.05, 0.102, 0.112), red)); item.add(mesh(box(0.162, 0.102, 0.035), red));
    item.position.set(0, 0.02, -0.03);
  } else {   // handheld device with the item's icon on its screen
    item = new THREE.Group();
    const caseMat = id === 'nuke' ? mat(0x1b1d22, { metalness: 0.5 }) : mat(0x30353d, { metalness: 0.4 });
    item.add(mesh(box(0.16, 0.12, 0.025), caseMat));
    const bg = { uav: '#0d3348', xray: '#123a2a', airstrike: '#3d2c08', nuke: '#2a3d10' }[id] || '#222';
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.095), new THREE.MeshBasicMaterial({ map: iconTexture(icon, bg), toneMapped: false }));
    screen.position.z = 0.0135; item.add(screen);
    if (id === 'nuke') item.add(mesh(box(0.06, 0.02, 0.015), caseMat, 0, 0.07, 0));          // case handle
    else item.add(mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.07, 6), mat(0x111111), 0.065, 0.09, 0)); // antenna
    item.rotation.set(0.75, -0.2, 0); item.position.set(-0.02, 0.05, -0.03);
  }
  g.add(item);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -0.1); g.add(muzzle);
  g.scale.setScalar(0.6); g.position.set(0.02, -0.01, -0.06);   // held low-right, a bit further out than a gun grip
  g.userData = { muzzle, held: true };
  return g;
}

// tank shell in flight: a glowing slug (points along -z)
export function makeShell() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.7, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffb040, toneMapped: false })));
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff8a30, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  glow.position.z = 0.25; g.add(glow);
  return g;
}

// ---------------------------------------------------------------- tech: grenade, camera, drone, jet
export function makeGrenade() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.SphereGeometry(0.11, 10, 8), mat(0x3d5a2a, { roughness: 0.7 })));
  g.add(mesh(box(0.06, 0.08, 0.06), mat(0x777777, { metalness: 0.6 }), 0, 0.12, 0));
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff3020 }));
  led.position.set(0, 0.06, 0.09); g.add(led);
  g.userData.led = led;
  return g;
}

export function makeCamera(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  g.add(mesh(box(0.12, 0.3, 0.06), mat(0x2b2f36), 0, -0.05, 0.12));               // wall bracket
  const head = new THREE.Group(); g.add(head);
  head.add(mesh(box(0.2, 0.18, 0.34), mat(0xd9dde3, { roughness: 0.5 })));
  head.add(mesh(box(0.21, 0.04, 0.35), mat(tc), 0, 0.1, 0));
  head.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.06, 12).rotateX(Math.PI / 2), mat(0x111111, { metalness: 0.8, roughness: 0.2 }), 0, 0, -0.19));
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff2020 }));
  led.position.set(0.06, 0.05, -0.17); head.add(led);
  // view cone (what the camera can see), team-tinted
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.2, 20, 1, true).rotateX(Math.PI / 2).translate(0, 0, -1.8),
    new THREE.MeshBasicMaterial({ color: tc, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide }));
  head.add(cone);
  g.userData = { led, head };
  return g;
}

export function makeDrone(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const body = mat(0x30353d, { metalness: 0.5, roughness: 0.4 });
  g.add(mesh(box(0.5, 0.18, 0.5), body));
  g.add(mesh(box(0.3, 0.08, 0.3), mat(tc, { emissive: tc, emissiveIntensity: 0.6 }), 0, 0.12, 0));
  g.add(mesh(box(0.08, 0.08, 0.2), mat(0x111111), 0, -0.13, -0.18)); // gun
  const rotors = [];
  for (const [x, z] of [[0.42, 0.42], [-0.42, 0.42], [0.42, -0.42], [-0.42, -0.42]]) {
    g.add(mesh(box(0.42, 0.04, 0.06), body, x / 2, 0.02, z / 2).rotateY(Math.atan2(x, z)));
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.01, 16), new THREE.MeshBasicMaterial({ color: 0x999999, transparent: true, opacity: 0.35, depthWrite: false }));
    r.position.set(x, 0.09, z); g.add(r); rotors.push(r);
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8), body, x, 0.05, z));
  }
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: tc }));
  light.position.set(0, -0.1, 0); g.add(light);
  g.userData = { rotors, light };
  return g;
}

export function makeJet(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const hull = mat(0x8a939e, { metalness: 0.5, roughness: 0.35 });
  const dark = mat(0x3a4048, { metalness: 0.4 });
  g.add(mesh(box(1.4, 1.2, 11), hull));                                            // fuselage
  g.add(mesh(new THREE.ConeGeometry(0.75, 3, 10).rotateX(-Math.PI / 2), hull, 0, 0, -7));    // nose
  g.add(mesh(box(0.9, 0.5, 2.2), mat(0x1a2a3a, { metalness: 0.8, roughness: 0.1 }), 0, 0.75, -3.2)); // canopy
  const wing = new THREE.Shape(); wing.moveTo(0, -2.5); wing.lineTo(6.5, 2.2); wing.lineTo(6.5, 3.4); wing.lineTo(0, 3.6);
  const wg = new THREE.ExtrudeGeometry(wing, { depth: 0.18, bevelEnabled: false }).rotateX(Math.PI / 2);
  for (const s of [1, -1]) { const w = mesh(wg, hull); w.scale.x = s; g.add(w); }
  // twin tail fins, swept back (shape x maps to -z after rotateY)
  const tail = new THREE.Shape(); tail.moveTo(0.1, 0.4); tail.lineTo(2.6, 0.4); tail.lineTo(1.0, 3.6); tail.lineTo(0, 3.6);
  const tg = new THREE.ExtrudeGeometry(tail, { depth: 0.14, bevelEnabled: false }).rotateY(Math.PI / 2).translate(0.07, 0, 5.6);
  for (const s of [1, -1]) { const t = mesh(tg, dark); t.rotation.z = s * 0.25; g.add(t); }
  g.add(mesh(box(3, 0.08, 1), mat(tc), 0, 0.62, 3.6));                             // team stripe
  const glow = new THREE.Mesh(new THREE.CircleGeometry(0.6, 16), new THREE.MeshBasicMaterial({ color: 0xffaa55, toneMapped: false }));
  glow.position.set(0, 0, 5.52); g.add(glow);
  mergeChildren(g);
  g.scale.setScalar(1.9);
  return g;
}

export function makeHeli(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const body = mat(new THREE.Color(tc).multiplyScalar(0.55).getHex(), { metalness: 0.4, roughness: 0.5, side: THREE.DoubleSide });
  const inner = mat(0x3a3f36, { roughness: 0.9, side: THREE.DoubleSide });
  const dark = mat(0x22262c, { metalness: 0.5 });
  const glass = mat(0x1a2a3a, { metalness: 0.9, roughness: 0.1, side: THREE.DoubleSide });
  // cabin made of panels (open at the back) so you can see it from inside
  g.add(mesh(box(2.6, 0.12, 5.5), inner, 0, -1.2, 0));                   // floor
  g.add(mesh(box(2.6, 0.12, 5.5), body, 0, 1.2, 0));                     // roof
  g.add(mesh(box(0.12, 2.4, 5.5), body, -1.3, 0, 0));                    // left wall
  g.add(mesh(box(0.12, 2.4, 2.0), body, 1.3, 0, -1.75));                 // right wall (front part)
  g.add(mesh(box(0.12, 2.4, 0.8), body, 1.3, 0, 2.35));                  // right wall (rear) – side door between
  g.add(mesh(box(2.6, 2.4, 0.12), inner, 0, 0, -2.75));                  // bulkhead to cockpit
  g.add(mesh(box(2.2, 1.6, 1.6), glass, 0, 0.2, -3.6));                  // cockpit glass
  g.add(mesh(box(2.6, 0.9, 1.6), body, 0, -0.75, -3.6));
  for (const sx of [-1, 1]) g.add(mesh(box(0.5, 0.45, 4.2), mat(0x5a4f3a, { roughness: 1 }), sx * 1.0, -0.85, 0.2)); // troop benches
  const lamp = new THREE.Mesh(box(0.3, 0.06, 0.3), new THREE.MeshBasicMaterial({ color: 0xff3020, toneMapped: false }));
  lamp.position.set(0, 1.12, 0.6); g.add(lamp);
  g.add(mesh(box(0.7, 0.7, 7), body, 0, 0.6, 6.2));                      // tail boom
  g.add(mesh(box(0.15, 2.2, 1.3), body, 0, 1.6, 9.4));                   // tail fin
  g.add(mesh(box(2.62, 0.3, 0.5), mat(tc), 0, 1.3, 0.5));                // team stripe
  for (const s of [1, -1]) {                                              // skids
    g.add(mesh(box(0.15, 0.15, 5.6), dark, s * 1.3, -1.9, 0));
    g.add(mesh(box(0.12, 0.6, 0.12), dark, s * 1.3, -1.55, -1.5));
    g.add(mesh(box(0.12, 0.6, 0.12), dark, s * 1.3, -1.55, 1.5));
  }
  // rear ramp: hinged at the bottom of the open back
  const ramp = new THREE.Group(); ramp.position.set(0, -1.2, 2.75); g.add(ramp);
  ramp.add(mesh(box(2.5, 0.12, 2.4), inner, 0, 0, 1.2));
  for (let i = 0; i < 5; i++) ramp.add(mesh(box(2.4, 0.05, 0.06), dark, 0, 0.08, 0.3 + i * 0.45));
  ramp.rotation.x = -Math.PI / 2;                                         // closed (vertical)
  const rotor = new THREE.Group(); rotor.position.y = 1.6; g.add(rotor);
  rotor.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 8), dark));
  for (let i = 0; i < 4; i++) { const b = mesh(box(0.35, 0.06, 7.5), dark, 0, 0.25, 0); b.rotation.y = i * Math.PI / 2; b.position.set(Math.sin(i * Math.PI / 2) * 3.7, 0.25, Math.cos(i * Math.PI / 2) * 3.7); rotor.add(b); }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(7.6, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
  disc.position.y = 0.28; rotor.add(disc);
  const tail = new THREE.Group(); tail.position.set(0.45, 1.6, 9.5); g.add(tail);
  for (let i = 0; i < 2; i++) { const b = mesh(box(0.05, 1.8, 0.2), dark); b.rotation.x = i * Math.PI / 2; tail.add(b); }
  lamp.userData.keep = true;
  mergeChildren(g); mergeChildren(ramp); mergeChildren(rotor);
  g.userData = { rotor, tail, ramp, lamp };
  g.scale.setScalar(1.15);
  return g;
}

export function makeChute(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2.6),
    [mat(tc, { side: THREE.DoubleSide }), mat(0xf2f2f2, { side: THREE.DoubleSide })]);
  // alternate gore colours
  canopy.geometry.clearGroups();
  const idx = canopy.geometry.index.count, per = idx / 16;
  for (let i = 0; i < 16; i++) canopy.geometry.addGroup(i * per, per, i % 2);
  canopy.scale.y = 0.6; canopy.position.y = 4.4; canopy.castShadow = true;
  g.add(canopy);
  const lineMat = new THREE.LineBasicMaterial({ color: 0x333333 });
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(Math.cos(a) * 1.9, 4.6, Math.sin(a) * 1.9), new THREE.Vector3(0, 1.5, 0)]);
    g.add(new THREE.Line(geo, lineMat));
  }
  return g;
}

// ---------------------------------------------------------------- insertion vehicles
function at(parent, obj, x, y, z) { obj.position.set(x, y, z); parent.add(obj); return obj; }
function wheel(r, w, m) { const g = new THREE.CylinderGeometry(r, r, w, 14).rotateZ(Math.PI / 2); return mesh(g, m); }

export function makeJeep(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ map: camoTexture(team), roughness: 0.75 });
  const dark = mat(0x1e2019, { roughness: 0.8 });
  const tire = mat(0x151515, { roughness: 0.95 });
  g.add(mesh(box(2.0, 0.6, 4.2), body, 0, 0.75, 0));                // chassis
  g.add(mesh(box(1.9, 0.45, 1.4), body, 0, 1.25, -1.35));            // hood
  g.add(mesh(box(1.7, 0.08, 0.06), mat(0x9fb8c8, { metalness: 0.8, roughness: 0.1 }), 0, 1.75, -0.55)); // windshield frame
  g.add(mesh(box(1.7, 0.5, 0.04), mat(0x223040, { transparent: true, opacity: 0.45 }), 0, 1.5, -0.56));
  g.add(mesh(box(2.0, 0.15, 0.3), dark, 0, 0.6, -2.15));              // bumper
  g.add(mesh(box(0.6, 0.06, 0.25), mat(0xfff2c0, { emissive: 0xfff2c0, emissiveIntensity: 1.2 }), 0.65, 1.1, -2.06)); // lights
  g.add(mesh(box(0.6, 0.06, 0.25), mat(0xfff2c0, { emissive: 0xfff2c0, emissiveIntensity: 1.2 }), -0.65, 1.1, -2.06));
  g.add(mesh(box(2.02, 0.12, 0.8), mat(tc), 0, 1.06, 0.6));           // team stripe
  for (const [x, z] of [[1.05, -1.35], [-1.05, -1.35], [1.05, 1.35], [-1.05, 1.35]]) at(g, wheel(0.45, 0.35, tire), x, 0.45, z);
  at(g, wheel(0.42, 0.3, tire).rotateX(Math.PI / 2), 0, 1.25, 2.2); // spare
  // roll bar + mounted MG
  g.add(mesh(box(1.9, 0.08, 0.08), dark, 0, 2.15, 0.55));
  for (const sx of [-0.92, 0.92]) g.add(mesh(box(0.08, 1.1, 0.08), dark, sx, 1.6, 0.55));
  const turret = new THREE.Group(); turret.position.set(0, 2.2, 0.55); g.add(turret);
  turret.add(mesh(box(0.14, 0.18, 1.1), dark, 0, 0.1, -0.4));
  turret.add(mesh(box(0.35, 0.3, 0.05), dark, 0, 0.15, -0.1));
  mergeChildren(g); mergeChildren(turret);
  g.userData = { turret };
  return g;
}

export function makeTank(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ map: camoTexture(team), roughness: 0.8, metalness: 0.15 });
  const dark = mat(0x1d1f19, { roughness: 0.9 });
  g.add(mesh(box(3.2, 0.9, 6.2), body, 0, 0.95, 0));                 // hull
  g.add(mesh(box(3.0, 0.4, 1.0), body, 0, 0.75, -3.3).rotateX(-0.5)); // glacis
  for (const sx of [-1.75, 1.75]) {
    g.add(mesh(box(0.7, 0.9, 6.6), dark, sx, 0.55, 0));               // tracks
    for (let i = 0; i < 6; i++) at(g, wheel(0.36, 0.72, mat(0x2a2a25)), sx, 0.42, -2.6 + i * 1.05);
    g.add(mesh(box(0.75, 0.08, 6.6), body, sx, 1.05, 0));             // fenders
  }
  const turret = new THREE.Group(); turret.position.set(0, 1.4, 0.3); g.add(turret);
  turret.add(mesh(box(2.2, 0.75, 2.6), body, 0, 0.4, 0));
  turret.add(mesh(box(2.22, 0.15, 0.6), mat(tc), 0, 0.55, 0.9));     // team band
  turret.add(mesh(new THREE.CylinderGeometry(0.13, 0.16, 4.2, 10).rotateX(Math.PI / 2), dark, 0, 0.45, -3.2)); // barrel
  turret.add(mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.5, 10).rotateX(Math.PI / 2), dark, 0, 0.45, -5.2)); // muzzle brake
  turret.add(mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.2, 12), dark, 0.5, 0.9, 0.4)); // hatch
  turret.add(mesh(new THREE.CylinderGeometry(0.01, 0.01, 1.6, 4), dark, -0.8, 1.5, 0.9)); // antenna
  mergeChildren(g); mergeChildren(turret);
  g.userData = { turret };
  return g;
}

export function makeBoat(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const hullM = new THREE.MeshStandardMaterial({ map: camoTexture(team), roughness: 0.6, metalness: 0.2 });
  const dark = mat(0x1b1d22);
  g.add(mesh(box(1.9, 0.6, 4.6), hullM, 0, 0.2, 0.2));
  const bow = mesh(new THREE.ConeGeometry(0.95, 1.6, 4).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4), hullM, 0, 0.2, -2.9); bow.scale.y = 0.45; g.add(bow);
  g.add(mesh(box(1.95, 0.25, 4.6), mat(0x222222), 0, 0.6, 0.2));     // inflatable collar
  g.add(mesh(box(1.96, 0.08, 1.4), mat(tc), 0, 0.75, 1.2));           // team stripe
  g.add(mesh(box(0.9, 0.5, 0.6), dark, 0, 0.75, -0.6));              // console
  g.add(mesh(box(0.5, 0.8, 0.5), dark, 0, 0.6, 2.7));                // outboard motor
  const turret = new THREE.Group(); turret.position.set(0, 1.25, -1.6); g.add(turret);
  turret.add(mesh(box(0.12, 0.16, 1.0), dark, 0, 0, -0.4));
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
  wake.position.set(0, -0.05, 5.2); g.add(wake);
  mergeChildren(g);
  g.userData = { turret, wake };
  return g;
}

// ---------------------------------------------------------------- draw-call reduction
// Merge the static mesh children of `parent` into as few meshes as possible:
//   - untextured parts -> one mesh with baked vertex colours (material colour [+ emissive glow])
//   - textured parts    -> one mesh per texture material
// Animated sub-groups (legs, arms, head, rotors, ramps…) are separate parents and stay movable.
export function mergeChildren(parent, vcMat) {
  const meshes = parent.children.filter(o => o.isMesh && !o.children.length && !Array.isArray(o.material) && !o.userData.keep
    && (o.material.isMeshStandardMaterial || o.material.isMeshBasicMaterial) && !o.material.transparent);
  if (meshes.length < 2) return vcMat;
  const groups = new Map();
  for (const m of meshes) {
    const key = m.material.map ? m.material.uuid : 'vc';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  const col = new THREE.Color(), em = new THREE.Color();
  for (const [key, list] of groups) {
    if (list.length < 2 && key !== 'vc') continue;
    const pos = [], nor = [], uv = [], colr = [], idx = [];
    for (const m of list) {
      m.updateMatrix();
      const g = m.geometry.clone().applyMatrix4(m.matrix);
      const base = pos.length / 3;
      const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
      col.copy(m.material.color || col.set(0xffffff));
      if (m.material.emissive && m.material.emissiveIntensity) { em.copy(m.material.emissive).multiplyScalar(m.material.emissiveIntensity * 0.6); col.add(em); }
      if (m.material.isMeshBasicMaterial) col.multiplyScalar(1.6);
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nor.push(n ? n.getX(i) : 0, n ? n.getY(i) : 1, n ? n.getZ(i) : 0);
        uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
        colr.push(col.r, col.g, col.b);
      }
      if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
      else for (let i = 0; i < p.count; i++) idx.push(base + i);
      g.dispose();
      parent.remove(m);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (key === 'vc') geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    if (key === 'vc' && !vcMat) vcMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15 });
    const merged = new THREE.Mesh(geo, key === 'vc' ? vcMat : list[0].material);
    merged.castShadow = true; merged.receiveShadow = true;
    parent.add(merged);
  }
  return vcMat;
}

// Merge every listed parent (and return the shared vertex-colour material, e.g. for glow effects).
export function mergeAll(parents) {
  let vc = null;
  for (const p of parents) vc = mergeChildren(p, vc);
  return vc;
}

// ---------------------------------------------------------------- battlefield decor
const charMat = new THREE.MeshStandardMaterial({ color: 0x24211e, roughness: 1, metalness: 0.2 });
const rustMat = new THREE.MeshStandardMaterial({ color: 0x5a3220, roughness: 1, metalness: 0.1 });
function burn(obj) {
  let i = 0;
  const drop = [];
  obj.traverse(o => { if (!o.isMesh) return; if (o.material.transparent || o.material.isMeshBasicMaterial) { drop.push(o); return; } o.material = (i++ % 3 === 0) ? rustMat : charMat; o.castShadow = true; o.receiveShadow = true; });
  for (const o of drop) o.parent.remove(o);   // rotor blur discs, lamps, glows
  return obj;
}

export function makeTankWreck() {
  const t = makeTank(0);
  burn(t);
  const tur = t.userData.turret;
  tur.rotation.y = 0.9; tur.rotation.z = 0.12; tur.position.y += 0.15;   // turret knocked askew
  t.rotation.z = 0.04;
  return t;
}

export function makeHeliWreck() {
  const h = makeHeli(0);
  burn(h);
  h.rotation.z = 1.25;                                 // lying on its side
  h.position.y = 1.2;
  const r = h.userData.rotor; r.rotation.set(0.5, 0.7, 0.3);   // bent rotor
  r.children.forEach((b, i) => { if (b.isMesh) b.rotation.x = (i % 2 ? 0.4 : -0.3); });
  h.userData.ramp.rotation.x = 0.2;
  return h;
}

export function makeDebris() {
  const g = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.3 + Math.random() * 0.6, 0.15 + Math.random() * 0.3, 0.3 + Math.random() * 0.6), i % 2 ? charMat : rustMat);
    m.position.set((Math.random() - 0.5) * 1.4, 0.1, (Math.random() - 0.5) * 1.4); m.rotation.set(Math.random(), Math.random() * 3, Math.random());
    m.castShadow = true; g.add(m);
  }
  return g;
}
