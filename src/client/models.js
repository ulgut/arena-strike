// Low-poly procedural models: soldiers, guns, pickups.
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
      g.add(mesh(box(0.05, 0.045, 0.012), dark, 0, 0.12, -0.13));
      g.add(new THREE.Mesh(box(0.006, 0.006, 0.004), new THREE.MeshBasicMaterial({ color: 0xff2020 })).translateY(0.12).translateZ(-0.122));
      sightY = 0.12;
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

// ---------------------------------------------------------------- soldier
export function makeSoldier(team) {
  const tc = TEAMS[team].color;
  const body = mat(tc, { roughness: 0.55 });
  const darkTeam = mat(new THREE.Color(tc).multiplyScalar(0.45).getHex(), { roughness: 0.7 });
  const gear = mat(0x2a2d33, { roughness: 0.8 });
  const skin = mat(0xc9a07a);
  const visor = mat(0x111111, { emissive: 0x33e0ff, emissiveIntensity: 1.6 });

  const root = new THREE.Group();
  const hips = new THREE.Group(); hips.position.y = 0.92; root.add(hips);
  const legs = [];
  for (const sx of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(sx * 0.13, 0, 0); hips.add(leg);
    leg.add(mesh(box(0.2, 0.5, 0.22), darkTeam, 0, -0.25, 0));
    leg.add(mesh(box(0.18, 0.42, 0.2), gear, 0, -0.68, 0));
    leg.add(mesh(box(0.2, 0.1, 0.3), gear, 0, -0.87, -0.04));
    legs.push(leg);
  }
  const torso = new THREE.Group(); torso.position.y = 0.92; root.add(torso);
  torso.add(mesh(box(0.56, 0.62, 0.32), body, 0, 0.33, 0));
  torso.add(mesh(box(0.5, 0.36, 0.08), gear, 0, 0.36, -0.18)); // vest plate
  torso.add(mesh(box(0.4, 0.32, 0.14), gear, 0, 0.38, 0.22));  // backpack
  const head = new THREE.Group(); head.position.y = 0.72; torso.add(head);
  head.add(mesh(box(0.28, 0.3, 0.28), skin, 0, 0.0, 0));
  head.add(mesh(box(0.33, 0.16, 0.33), darkTeam, 0, 0.12, 0)); // helmet
  head.add(mesh(box(0.26, 0.07, 0.04), visor, 0, 0.02, -0.15));
  // arms + gun (pitch with aim)
  const arms = new THREE.Group(); arms.position.set(0, 0.55, 0); torso.add(arms);
  arms.add(mesh(box(0.13, 0.13, 0.42), body, 0.3, -0.06, -0.15));
  arms.add(mesh(box(0.13, 0.13, 0.42), body, -0.2, -0.08, -0.22));
  const gunHolder = new THREE.Group(); gunHolder.position.set(0.12, -0.05, -0.35); arms.add(gunHolder);
  // shield bubble + power aura
  const shield = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), new THREE.MeshBasicMaterial({ color: 0x55aaff, transparent: true, opacity: 0.18, depthWrite: false }));
  shield.position.y = 0.95; shield.visible = false; root.add(shield);
  const aura = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.75, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3333, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
  aura.position.y = 0.05; aura.visible = false; root.add(aura);

  root.userData = { hips, legs, torso, arms, gunHolder, head, shield, aura, gunId: null, gun: null, bodyMat: body };
  return root;
}

export function setSoldierGun(s, id) {
  const u = s.userData;
  if (u.gunId === id) return false;
  if (u.gun) u.gunHolder.remove(u.gun);
  u.gun = makeGun(id);
  u.gun.scale.setScalar(1.25);
  u.gunHolder.add(u.gun);
  u.gunId = id;
  return true;
}

// ---------------------------------------------------------------- pickups
export function makePickup(pk) {
  const g = new THREE.Group();
  const ringColor = pk.kind === 'health' ? 0x44ff88 : 0xffc040;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.12, 20), mat(0x30343a, { metalness: 0.6 }));
  base.position.y = 0.06; base.receiveShadow = true; g.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 6, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: ringColor }));
  ring.position.y = 0.13; g.add(ring);
  const item = new THREE.Group(); item.position.y = 0.9; g.add(item);
  if (pk.kind === 'health') {
    item.add(mesh(box(0.5, 0.5, 0.5), mat(0xf4f4f4)));
    const red = mat(0xe02424, { emissive: 0x600000 });
    item.add(mesh(box(0.52, 0.14, 0.36), red)); item.add(mesh(box(0.52, 0.36, 0.14), red));
    item.add(mesh(box(0.14, 0.52, 0.36), red).rotateZ(Math.PI / 2));
  } else {
    const gun = makeGun(pk.w); gun.scale.setScalar(1.6); gun.rotation.y = Math.PI / 2; item.add(gun);
  }
  const glow = new THREE.PointLight(ringColor, 0, 0); void glow;
  g.position.set(pk.x, pk.y, pk.z);
  g.userData = { item, ring };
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
  g.scale.setScalar(1.3);
  return g;
}

export function makeHeli(team) {
  const tc = TEAMS[team].color;
  const g = new THREE.Group();
  const body = mat(new THREE.Color(tc).multiplyScalar(0.55).getHex(), { metalness: 0.4, roughness: 0.5 });
  const dark = mat(0x22262c, { metalness: 0.5 });
  const glass = mat(0x1a2a3a, { metalness: 0.9, roughness: 0.1 });
  g.add(mesh(box(2.6, 2.4, 5.5), body, 0, 0, 0));                        // cabin
  g.add(mesh(box(2.2, 1.6, 1.6), glass, 0, 0.2, -3.2));                  // cockpit glass
  g.add(mesh(box(0.7, 0.7, 7), body, 0, 0.5, 6));                        // tail boom
  g.add(mesh(box(0.15, 2.2, 1.3), body, 0, 1.6, 9.2));                   // tail fin
  g.add(mesh(box(2.6, 0.3, 0.5), mat(tc), 0, 1.25, 0.5));                // team stripe
  g.add(mesh(box(0.25, 2.0, 2.8), mat(0x0a0a0a), 1.32, -0.1, 0.4));      // open side door (dark)
  for (const s of [1, -1]) {                                              // skids
    g.add(mesh(box(0.15, 0.15, 5.6), dark, s * 1.3, -1.75, 0));
    g.add(mesh(box(0.12, 0.6, 0.12), dark, s * 1.3, -1.4, -1.5));
    g.add(mesh(box(0.12, 0.6, 0.12), dark, s * 1.3, -1.4, 1.5));
  }
  const rotor = new THREE.Group(); rotor.position.y = 1.6; g.add(rotor);
  rotor.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 8), dark));
  for (let i = 0; i < 4; i++) { const b = mesh(box(0.35, 0.06, 7.5), dark, 0, 0.25, 0); b.rotation.y = i * Math.PI / 2; b.position.set(Math.sin(i * Math.PI / 2) * 3.7, 0.25, Math.cos(i * Math.PI / 2) * 3.7); rotor.add(b); }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(7.6, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
  disc.position.y = 0.28; rotor.add(disc);
  const tail = new THREE.Group(); tail.position.set(0.45, 1.6, 9.3); g.add(tail);
  for (let i = 0; i < 2; i++) { const b = mesh(box(0.05, 1.8, 0.2), dark); b.rotation.x = i * Math.PI / 2; tail.add(b); }
  g.userData = { rotor, tail };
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
  g.visible = false;
  return g;
}
