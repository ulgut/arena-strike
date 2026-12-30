// Weapon definitions and the per-player weapon state machine (shared by host + clients).

export const WEAPONS = {
  pistol:  { id: 'pistol',  name: 'Pistol',        dmg: 26, head: 2.0, rate: 0.26, auto: false, mag: 12, reload: 1.1, spread: 0.010, pellets: 1, near: 25, far: 70,  minF: 0.6, recoil: 0.018, range: 150, ads: 1.25 },
  rifle:   { id: 'rifle',   name: 'Assault Rifle', dmg: 21, head: 1.8, rate: 0.10, auto: true,  mag: 30, reload: 1.8, spread: 0.016, pellets: 1, near: 35, far: 90,  minF: 0.6, recoil: 0.012, range: 200, ads: 1.5 },
  smg:     { id: 'smg',     name: 'SMG',           dmg: 15, head: 1.6, rate: 0.065,auto: true,  mag: 40, reload: 1.5, spread: 0.032, pellets: 1, near: 15, far: 45,  minF: 0.45,recoil: 0.009, range: 120, ads: 1.3 },
  shotgun: { id: 'shotgun', name: 'Shotgun',       dmg: 13, head: 1.4, rate: 0.85, auto: false, mag: 6,  reload: 2.2, spread: 0.07,  pellets: 9, near: 7,  far: 25,  minF: 0.25,recoil: 0.06,  range: 60, ads: 1.2 },
  sniper:  { id: 'sniper',  name: 'Sniper Rifle',  dmg: 95, head: 2.5, rate: 1.25, auto: false, mag: 5,  reload: 2.4, spread: 0.05,  zoomSpread: 0.0012, zoom: 4, pellets: 1, near: 300, far: 400, minF: 1, recoil: 0.07, range: 400 },
};

// Not carried by players: used by streak tech for damage/falloff.
WEAPONS.drone = { id: 'drone', name: 'Attack Drone', dmg: 11, head: 1.5, rate: 0.3, auto: true, mag: 999, reload: 0, spread: 0.03, pellets: 1, near: 20, far: 50, minF: 0.6, recoil: 0, range: 60, hidden: true };

export const PRIMARIES = ['rifle', 'smg', 'shotgun', 'sniper'];

// reserve: spare rounds (undefined = unlimited: your starting guns, bots, PSG). Picked-up guns are finite:
// a full magazine + PICKUP_MAGS spare magazines; run over the same gun again for more.
export const PICKUP_MAGS = 3, DROP_MAGS = 2;
export function makeWeaponState(id, finite = false) {
  const st = { id, mag: WEAPONS[id].mag, next: 0, reloadUntil: 0 };
  if (finite) st.reserve = WEAPONS[id].mag * PICKUP_MAGS;
  return st;
}
export const hasAmmo = w => w.mag > 0 || w.reserve == null || w.reserve > 0;

export function defaultLoadout() {
  return [makeWeaponState('rifle'), makeWeaponState('pistol')];
}

// "PSG" cheat: a human named PSG gets every gun, permanent power-ups, huge HP and stocked gadgets.
export const ALL_GUNS = ['rifle', 'smg', 'shotgun', 'sniper', 'pistol'];
export const isPSG = name => /^\s*psg\s*$/i.test(name || '');
export function loadoutFor(p) { return p.psg ? ALL_GUNS.map(makeWeaponState) : defaultLoadout(); }

export function damageFalloff(def, dist) {
  if (dist <= def.near) return 1;
  if (dist >= def.far) return def.minF;
  const t = (dist - def.near) / (def.far - def.near);
  return 1 + (def.minF - 1) * t;
}

export function forwardFrom(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

// Random direction inside a cone of half-angle `spread` around d.
export function spreadDir(d, spread) {
  if (spread <= 0) return d.slice();
  // build orthonormal basis
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(d[1]) > 0.95) { ux = 1; uy = 0; }
  // right = d x up
  let rx = d[1] * uz - d[2] * uy, ry = d[2] * ux - d[0] * uz, rz = d[0] * uy - d[1] * ux;
  const rl = Math.hypot(rx, ry, rz); rx /= rl; ry /= rl; rz /= rl;
  // up2 = right x d
  const vx = ry * d[2] - rz * d[1], vy = rz * d[0] - rx * d[2], vz = rx * d[1] - ry * d[0];
  const r = spread * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
  const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
  const x = d[0] + rx * ca + vx * sa, y = d[1] + ry * ca + vy * sa, z = d[2] + rz * ca + vz * sa;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/**
 * Advance a player's weapon state given button input.
 * p: { weapons, cur, fireHeld, swapUntil, power, zoom, x,y,z, vx,vz, onGround }
 * input: { fire, reload, swap, zoom }
 * Returns { fired: bool, dirsBase: [dx,dy,dz] | null, pellets: [[dx,dy,dz]...] } or null.
 */
export function weaponTick(p, now, input, aimDir) {
  const w = p.weapons[p.cur];
  const def = WEAPONS[w.id];
  const rapid = p.power && p.power.rapid > now;

  // hotbar: pick a slot directly (input.slot), or cycle with swap
  const pick = input.slot != null && input.slot !== p.cur && p.weapons[input.slot] ? input.slot : -1;
  if (pick >= 0 || (input.swap && !p.swapHeld && p.weapons.length > 1)) {
    p.cur = pick >= 0 ? pick : (p.cur + 1) % p.weapons.length;
    p.swapUntil = now + 0.15;
    p.weapons[p.cur].reloadUntil = 0;
    w.reloadUntil = 0;
  }
  p.swapHeld = !!input.swap;
  const cw = p.weapons[p.cur];
  const cdef = WEAPONS[cw.id];
  if (cw !== w) { p.fireHeld = !!input.fire; return null; }

  if (w.reloadUntil && now >= w.reloadUntil) {
    if (w.reserve == null) w.mag = def.mag;
    else { const take = Math.min(def.mag - w.mag, w.reserve); w.mag += take; w.reserve -= take; }
    w.reloadUntil = 0;
  }
  const canReload = w.reserve == null || w.reserve > 0;
  if (input.reload && !w.reloadUntil && w.mag < def.mag && canReload) w.reloadUntil = now + def.reload;

  let result = null;
  const trigger = input.fire && (def.auto || !p.fireHeld);
  if (trigger && now >= w.next && now >= (p.swapUntil || 0) && !w.reloadUntil) {
    if (w.mag <= 0) {
      if (canReload) w.reloadUntil = now + def.reload;
      else {   // completely out: switch to a gun that still has ammo
        const k = p.weapons.findIndex(x => x !== w && hasAmmo(x));
        if (k >= 0) { p.cur = k; p.swapUntil = now + 0.15; }
      }
    } else {
      if (!rapid) w.mag--;
      w.next = now + def.rate * (rapid ? 0.55 : 1);
      const moving = Math.hypot(p.vx || 0, p.vz || 0) > 1.5;
      let spread = def.spread;
      if (p.zoom) spread = def.zoomSpread || spread * 0.55;
      if (moving) spread *= def.zoomSpread ? 1.6 : 1.35;
      if (!p.onGround) spread *= 1.6;
      else if (p.crouch) spread *= 0.7;
      const pellets = [];
      for (let i = 0; i < def.pellets; i++) pellets.push(spreadDir(aimDir, spread));
      // dual wield: the second gun fires too (a bit less accurate)
      if (p.dual) for (let i = 0; i < def.pellets; i++) pellets.push(spreadDir(aimDir, spread * 1.3 + 0.004));
      result = { weapon: w.id, pellets };
      if (w.mag <= 0 && !rapid && canReload) w.reloadUntil = now + def.reload + 0.15;
    }
  }
  p.fireHeld = !!input.fire;
  void cdef;
  return result;
}
