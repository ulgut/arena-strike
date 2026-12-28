// Helicopter insertion sequence (shared by host simulation and online clients):
//   'heli'  – you ride inside the cabin, flying in from your base. Look around only.
//   'exit'  – the rear ramp is open; you jump off it (no control for a moment).
//   'free'  – skydiving. Look around only. SPACE pulls the parachute (auto-pulls near the ground).
//   'chute' – parachute open: steer with WASD and shoot.
// Landing ends the sequence.
import { movePlayer } from './movement.js';

export const HELI_ALT = 80;          // drop altitude above the landing area
export const HELI_RIDE = 2.6;        // seconds inside the cabin before the ramp opens
export const RAMP_LEAD = 0.9;        // ramp starts opening this long before you jump
export const WALK_T = 0.3;           // quick step to the ramp edge (eases in)
export const EXIT_T = 0.55;          // step + jump before the skydive starts
export const AUTO_CHUTE_AGL = 26;    // parachute auto-deploys at this height above ground
const HELI_SPEED = 22;

// Heli flight: approach the drop point, then keep going and climb away.
export function heliPos(h, t) {
  const fx = -Math.sin(h.yaw), fz = -Math.cos(h.yaw);
  const dt = t - h.dropAt;                    // < 0 before the drop
  const away = Math.max(0, dt - 1.2);         // hold steady while the squad jumps, then pull away
  const d = dt * HELI_SPEED + away * away * 4;   // steady cruise through the drop, then accelerate away
  return {
    x: h.ex + fx * d, z: h.ez + fz * d, y: h.y + away * away * 1.5 + Math.sin(t * 1.3) * 0.25,
    fx, fz, vx: fx * HELI_SPEED, vz: fz * HELI_SPEED, ramp: t > h.dropAt - RAMP_LEAD ? 1 : 0,
  };
}

export function makeHeli(id, team, ex, ez, groundY, baseX, baseZ, now, altExtra = 0) {
  // fly in from the base side toward the drop point
  let yaw = Math.atan2(-(ex - baseX), -(ez - baseZ));
  if (!isFinite(yaw)) yaw = 0;
  return { id, team, ex, ez, y: groundY + HELI_ALT + altExtra, yaw, t0: now, dropAt: now + HELI_RIDE };
}

/**
 * Advance a player that is in the drop sequence. Returns true when the player may use weapons
 * (only under the parachute). Sets p.chuteEv when the parachute opens this tick.
 */
export function dropStep(world, p, inp, now, dt, heli, speedMul = 1) {
  if (p.drop === 'heli') {
    if (!heli) { p.drop = 'free'; p.dropT = now; return false; }
    const s = heliPos(heli, now);
    const so = p.seatOff || 0;   // squad seats: alternate sides of the cabin
    p.x = s.x + s.fx * 0.5 - s.fz * so; p.z = s.z + s.fz * 0.5 + s.fx * so; p.y = s.y - 1.25;
    p.vx = s.vx; p.vz = s.vz; p.vy = 0; p.onGround = false;
    p.dropAt = heli.dropAt;
    if (now >= heli.dropAt + (p.jumpDelay || 0)) { p.drop = 'exit'; p.dropT = now; p.jumped = false; }
    return false;
  }
  if (p.drop === 'exit' && !p.jumped) {
    // walk down the cabin to the open ramp (still riding along with the heli), then jump
    const s = heliPos(heli || { ex: p.x, ez: p.z, y: p.y + 1.25, yaw: 0, dropAt: now }, now), lin = Math.min(1, (now - p.dropT) / WALK_T), k = lin * lin;   // ease-in
    const so = (p.seatOff || 0) * (1 - k);
    p.x = s.x + s.fx * (0.5 - 3.4 * k) - s.fz * so; p.z = s.z + s.fz * (0.5 - 3.4 * k) + s.fx * so; p.y = s.y - 1.25 - k * 0.3;
    p.vx = s.vx; p.vz = s.vz; p.vy = 0; p.onGround = false;
    if (lin >= 1) { p.jumped = true; p.vx = s.vx * 0.4 - s.fx * 9; p.vz = s.vz * 0.4 - s.fz * 9; p.vy = 2; }
    return false;
  }
  if (p.drop === 'exit' && now - p.dropT >= EXIT_T) { p.drop = 'free'; p.dropT = now; }
  p.agl = p.y - world.groundBelow(p.x, p.y, p.z);
  if (p.drop === 'free') {
    const pullAt = p.chuteAGL ?? AUTO_CHUTE_AGL;
    if (((inp.jump || inp.chute) && now - p.dropT > 0.2) || p.agl < pullAt) { p.drop = 'chute'; p.dropT = now; p.chuteEv = true; inp.chute = false; }
  }
  const control = p.drop === 'chute';
  movePlayer(world, p, control ? inp.fwd || 0 : 0, control ? inp.strafe || 0 : 0, false, dt, speedMul, false);
  return control && !!p.drop;
}

// phase <-> small integer for the network
export const DROP_CODE = { chute: 1, free: 2, heli: 3, exit: 4 };
export const DROP_NAME = [null, 'chute', 'free', 'heli', 'exit'];
