// Character movement: acceleration, gravity, AABB collision with auto step-up/step-down.
import { GRAVITY, JUMP_V, RUN_SPEED, PLAYER_R, PLAYER_H, STEP_H, CROUCH_H, CROUCH_SPEED } from './constants.js';

/**
 * p: { x,y,z, vx,vy,vz, onGround, yaw }
 * fwd/strafe in [-1,1] relative to yaw. speedMul for powerups.
 */
export function movePlayer(world, p, fwd, strafe, jump, dt, speedMul = 1, crouch = false) {
  if (crouch) p.crouch = true;
  else if (p.crouch && !world.collide(p.x, p.y + 0.01, p.z, PLAYER_R, PLAYER_H)) p.crouch = false;
  const H = p.crouch ? CROUCH_H : PLAYER_H;
  if (p.crouch && p.onGround) speedMul *= CROUCH_SPEED;
  const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
  // forward = (-sin, -cos), right = (cos, -sin)
  let wx = -sy * fwd + cy * strafe;
  let wz = -cy * fwd - sy * strafe;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) { wx /= wl; wz /= wl; }
  const speed = RUN_SPEED * speedMul;
  const tx = wx * speed, tz = wz * speed;
  const rate = p.onGround ? 14 : (wl > 0.01 ? 3 : 0.3);
  const k = Math.min(1, rate * dt);
  p.vx += (tx - p.vx) * k;
  p.vz += (tz - p.vz) * k;

  if (jump && p.onGround) { p.vy = JUMP_V; p.onGround = false; p.jumped = true; }
  p.vy -= GRAVITY * dt;
  if (p.vy < -40) p.vy = -40;

  const wasGround = p.onGround;
  moveHoriz(world, p, p.vx * dt, 0, H);
  moveHoriz(world, p, 0, p.vz * dt, H);

  // vertical
  const ny = p.y + p.vy * dt;
  if (p.vy <= 0) {
    const g = world.groundBelow(p.x, p.y + 0.001, p.z);
    if (ny <= g) {
      p.y = g; p.vy = 0; p.onGround = true;
    } else if (wasGround && !p.jumped && p.y - g <= STEP_H + 0.05) {
      // snap down stairs / small ledges
      p.y = g; p.vy = 0; p.onGround = true;
    } else {
      p.y = ny; p.onGround = false;
    }
  } else {
    const b = world.collide(p.x, ny, p.z, PLAYER_R, H);
    if (b && !b.bounds) { p.y = Math.min(p.y, b.minY - H - 0.001); p.vy = 0; }
    else p.y = ny;
    p.onGround = false;
  }
  p.jumped = false;
  if (p.y < world.floorY) { p.y = world.floorY; p.vy = 0; p.onGround = true; }
}

function moveHoriz(world, p, dx, dz, H) {
  if (dx === 0 && dz === 0) return;
  const nx = p.x + dx, nz = p.z + dz;
  const b = world.collide(nx, p.y, nz, PLAYER_R, H);
  if (!b) { p.x = nx; p.z = nz; return; }
  // step up
  if (!b.bounds && p.onGround) {
    const top = b.maxY;
    if (top - p.y > 0 && top - p.y <= STEP_H && !world.collide(nx, top + 0.001, nz, PLAYER_R, H)) {
      p.x = nx; p.z = nz; p.y = top; return;
    }
  }
  // slide: clamp against the face
  if (dx !== 0) {
    let cx = b.bounds ? Math.sign(dx) * (world.half - PLAYER_R - 0.001) : (dx > 0 ? b.minX - PLAYER_R - 0.001 : b.maxX + PLAYER_R + 0.001);
    cx = Math.max(Math.min(cx, Math.max(p.x, nx)), Math.min(p.x, nx));
    if (!world.collide(cx, p.y, p.z, PLAYER_R, H)) p.x = cx;
    p.vx = 0;
  } else {
    let cz = b.bounds ? Math.sign(dz) * (world.half - PLAYER_R - 0.001) : (dz > 0 ? b.minZ - PLAYER_R - 0.001 : b.maxZ + PLAYER_R + 0.001);
    cz = Math.max(Math.min(cz, Math.max(p.z, nz)), Math.min(p.z, nz));
    if (!world.collide(p.x, p.y, cz, PLAYER_R, H)) p.z = cz;
    p.vz = 0;
  }
}
