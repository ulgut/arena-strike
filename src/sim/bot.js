// Bot AI: target acquisition with reaction time, imperfect-but-improving aim, strafing/jumping,
// retreating to cover when hurt, health/weapon seeking, and A* navigation across floors.
import { EYE_H, BOT_LEVELS } from './constants.js';
import { WEAPONS } from './weapons.js';
import { throwDir } from './gadgets.js';

const PREF_DIST = { shotgun: 6, smg: 12, pistol: 16, rifle: 22, sniper: 45 };

export function botUpdate(game, p, dt) {
  if (!p.bot) p.bot = new BotBrain(p, game);
  p.bot.update(dt);
}

function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 0.87; }
function angDiff(a, b) { let d = a - b; return Math.atan2(Math.sin(d), Math.cos(d)); }

class BotBrain {
  constructor(p, game) {
    this.p = p; this.g = game;
    this.lvl = BOT_LEVELS[game.botLevel] || BOT_LEVELS.hard;
    this.thinkT = Math.random() * 0.2;
    this.reset();
  }

  reset() {
    this.path = null; this.pi = 0; this.goal = null; this.goalKind = null; this.repathT = 0;
    this.target = null; this.visible = false; this.seenSince = 0;
    this.lastSeen = null; this.lastSeenT = -99;
    this.strafeDir = Math.random() < 0.5 ? 1 : -1; this.strafeT = 0;
    this.errYaw = 0; this.errPitch = 0; this.errT = 0;
    this.retreatUntil = 0; this.stuckT = 0; this.stuckX = this.p.x; this.stuckZ = this.p.z; this.stuckN = 0;
    this.huntT = 0; this.aimHead = false; this.jumpCd = 0;
  }

  onHurt(attacker) {
    if (!this.visible) {
      this.lastSeen = { x: attacker.x, y: attacker.y, z: attacker.z };
      this.lastSeenT = this.g.time;
      // turn toward the threat quickly
      this.alertYaw = Math.atan2(-(attacker.x - this.p.x), -(attacker.z - this.p.z));
    }
  }

  think() {
    const g = this.g, p = this.p, now = g.time;
    const ex = p.x, ey = p.y + EYE_H, ez = p.z;
    let best = null, bestD = 1e9, curVisible = false;
    for (const q of g.players.values()) {
      if (!q.alive || q.team === p.team || q.ride || q.drop === 'heli') continue;   // invulnerable insertions aren't worth shooting
      const d = Math.hypot(q.x - ex, q.z - ez, (q.y - p.y) * 0.5);
      if (d > 110) continue;
      const vis = g.world.los(ex, ey, ez, q.x, q.y + 1.2, q.z) || g.world.los(ex, ey, ez, q.x, q.y + 1.65, q.z);
      if (!vis) continue;
      // facing matters a little: targets behind us take longer to notice unless close
      const yawTo = Math.atan2(-(q.x - ex), -(q.z - ez));
      const behind = Math.abs(angDiff(yawTo, p.yaw)) > 1.9;
      const score = d + (behind && d > 12 ? 25 : 0) - (q.id === this.target ? 15 : 0);
      if (q.id === this.target) curVisible = true;
      if (score < bestD) { bestD = score; best = q; }
    }
    if (best) {
      if (best.id !== this.target || !this.visible) {
        this.seenSince = now + (best.id === this.target && now - this.lastSeenT < 1 ? -this.lvl.reaction * 0.6 : 0);
        this.aimHead = Math.random() < this.lvl.headChance;
      }
      this.target = best.id;
      this.visible = true;
      this.lastSeen = { x: best.x, y: best.y, z: best.z };
      this.lastSeenT = now;
    } else {
      this.visible = false;
      if (!curVisible && this.target && now - this.lastSeenT > 5) this.target = null;
    }

    // health-based retreat
    if (this.visible && p.hp < p.maxHp * 0.35 && p.shield <= 0 && now > this.retreatUntil + 6) this.planRetreat(best);

    // navigation goal
    const nav = g.nav;
    this.repathT -= 0.2;
    if (now < this.retreatUntil) return;
    const w = p.weapons[p.cur];
    if (this.visible) {
      const q = g.players.get(this.target);
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      const pref = PREF_DIST[w.id] || 18;
      if (d > pref + 10 || Math.abs(q.y - p.y) > 3) this.setGoal(q.x, q.y, q.z, 'chase', 1.2);
      else { this.path = null; this.goalKind = 'fight'; }
      return;
    }
    if (p.order && now < p.order.until) {
      const o = p.order, f = o.follow && g.players.get(o.follow);
      const tx = f && f.alive ? f.x : o.x, tz = f && f.alive ? f.z : o.z, ty = f && f.alive ? f.y : o.y;
      if (Math.hypot(tx - p.x, tz - p.z) > 4) { this.setGoal(tx, ty, tz, 'order', 2); return; }
      this.path = null; return;
    }
    if (p.hp < p.maxHp * 0.6) {
      const hp = this.nearestPickup(pk => pk.kind === 'health', 45);
      if (hp) { this.setGoal(hp.x, hp.y, hp.z, 'health', 3); return; }
    }
    if (this.lastSeen && now - this.lastSeenT < 6) { this.setGoal(this.lastSeen.x, this.lastSeen.y, this.lastSeen.z, 'last', 2); return; }
    if (p.weapons[0].id === 'rifle' || p.weapons[0].mag === 0) {
      const wp = this.nearestPickup(pk => pk.kind === 'weapon' && pk.w !== 'rifle', 35);
      if (wp) { this.setGoal(wp.x, wp.y, wp.z, 'weapon', 3); return; }
    }
    // hunt: head toward some enemy's general area (keeps the action flowing on big maps)
    if (!this.path || this.goalKind !== 'hunt' || now > this.huntT) {
      this.huntT = now + 4 + Math.random() * 3;
      const enemies = [...g.players.values()].filter(q => q.alive && q.team !== p.team);
      if (enemies.length && Math.random() < 0.8) {
        const q = enemies[(Math.random() * enemies.length) | 0];
        this.setGoal(q.x + gauss() * 8, q.y, q.z + gauss() * 8, 'hunt', 0, true);
      } else {
        const n = nav.randomMain();
        this.setGoal(nav.x[n], nav.y[n], nav.z[n], 'hunt', 0, true);
      }
    }
  }

  nearestPickup(filter, maxD) {
    let best = null, bd = maxD;
    for (const pk of this.g.pickups) {
      if (!pk.active || !filter(pk)) continue;
      const d = Math.hypot(pk.x - this.p.x, pk.z - this.p.z);
      if (d < bd) { bd = d; best = pk; }
    }
    return best;
  }

  planRetreat(threat) {
    const g = this.g, p = this.p, nav = g.nav;
    let best = -1, bestS = -1e9;
    for (let k = 0; k < 30; k++) {
      const n = nav.randomMain();
      const d = Math.hypot(nav.x[n] - p.x, nav.z[n] - p.z);
      if (d < 6 || d > 30) continue;
      let s = -d * 0.3;
      if (threat) {
        const dt = Math.hypot(nav.x[n] - threat.x, nav.z[n] - threat.z);
        s += dt * 0.5;
        if (!g.world.los(threat.x, threat.y + EYE_H, threat.z, nav.x[n], nav.y[n] + 1.2, nav.z[n])) s += 30;
      }
      if (s > bestS) { bestS = s; best = n; }
    }
    if (best >= 0) {
      this.retreatUntil = g.time + 3.5;
      this.setGoal(nav.x[best], nav.y[best], nav.z[best], 'retreat', 0, true);
    }
  }

  setGoal(x, y, z, kind, tol = 2, force = false) {
    const nav = this.g.nav;
    if (!force && this.path && this.goal && this.goalKind === kind && this.repathT > 0 &&
        Math.hypot(this.goal.x - x, this.goal.z - z) < Math.max(tol, 1)) return;
    if ((this.g.pathBudget ?? 1) <= 0) { this.repathT = 0; return; }   // out of path budget this tick: try again shortly
    this.g.pathBudget--;
    const s = nav.nearest(this.p.x, this.p.y, this.p.z);
    // big maps: never search more than ~90 m at once; head for a waypoint that way and re-plan from there
    const goal = { x, y, z };   // remembered as asked (not the waypoint), so the same request doesn't re-plan
    const fx = x - this.p.x, fz = z - this.p.z, fd = Math.hypot(fx, fz);
    if (fd > 90) {
      for (let k = 0; k < 6; k++) {
        const d = 90 - k * 10, wx = this.p.x + fx / fd * d + (k ? (Math.random() - 0.5) * 20 : 0), wz = this.p.z + fz / fd * d + (k ? (Math.random() - 0.5) * 20 : 0);
        const n = nav.nearest(wx, 30, wz);
        if (n >= 0 && nav.comp[n] === nav.mainComp) { x = nav.x[n]; y = nav.y[n]; z = nav.z[n]; break; }
      }
    }
    let t = nav.nearest(x, y + 0.5, z);
    if (t < 0 || nav.comp[t] !== nav.mainComp) t = nav.nearest(x, y + 50, z);
    if (s < 0 || t < 0) { this.path = null; return; }
    this.path = nav.path(s, t);
    this.pi = 0;
    this.goal = goal;
    this.goalKind = kind;
    this.repathT = 1.5;
  }

  update(dt) {
    const g = this.g, p = this.p, now = g.time, lvl = this.lvl;
    this.thinkT -= dt;
    if (this.thinkT <= 0) { this.thinkT = 0.18 + Math.random() * 0.08; this.think(); }
    const input = { fwd: 0, strafe: 0, jump: false, fire: false, reload: false, swap: false, zoom: false };
    let tgt = this.target ? g.players.get(this.target) : null;
    if (tgt && !tgt.alive) { tgt = null; this.target = null; this.visible = false; }
    const w = p.weapons[p.cur];
    const def = WEAPONS[w.id];
    const ex = p.x, ey = p.y + EYE_H, ez = p.z;
    let moveX = 0, moveZ = 0;

    if (tgt && this.visible) {
      const dist = Math.hypot(tgt.x - ex, tgt.z - ez);
      const lead = Math.min(0.15, dist / 400);
      const tx = tgt.x + tgt.vx * lead, tz = tgt.z + tgt.vz * lead;
      const ty = tgt.y + (this.aimHead ? 1.62 : 1.15);
      const wantYaw = Math.atan2(-(tx - ex), -(tz - ez));
      const wantPitch = Math.atan2(ty - ey, Math.hypot(tx - ex, tz - ez));
      // aim error: re-rolled periodically, shrinks as the bot "settles" on the target
      this.errT -= dt;
      if (this.errT <= 0) {
        this.errT = 0.3 + Math.random() * 0.4;
        const focus = Math.max(0.75, 1.7 - (now - this.seenSince) * 0.6);   // settles, but never laser-accurate
        const tspeed = Math.hypot(tgt.vx, tgt.vz) / 7;
        const mag = lvl.aimErr * focus * (1 + tspeed * 0.6) * (p.onGround ? 1 : 1.5);
        this.errYaw = gauss() * mag; this.errPitch = gauss() * mag * 0.6;
      }
      const aimYaw = wantYaw + this.errYaw, aimPitch = wantPitch + this.errPitch;
      const maxTurn = lvl.turn * dt;
      const dy = angDiff(aimYaw, p.yaw);
      p.yaw += Math.max(-maxTurn, Math.min(maxTurn, dy));
      p.pitch += Math.max(-maxTurn, Math.min(maxTurn, aimPitch - p.pitch));
      const onTarget = Math.abs(angDiff(wantYaw, p.yaw)) < Math.max(0.06, 1.2 / Math.max(dist, 1)) + Math.abs(this.errYaw);
      if (now - this.seenSince > lvl.reaction && onTarget && dist < def.range * 0.9) {
        input.fire = def.auto ? true : !p.fireHeld;
        if (w.id === 'sniper' && dist > 12) { input.zoom = true; input.crouch = true; }
      }
      // frag grenades: lob at targets in mid range (more often if they're camping behind cover)
      if (p.gren > 0 && dist > 9 && dist < 30 && now > (this.grenT || 0) && now - this.seenSince > lvl.reaction) {
        this.grenT = now + 3 + Math.random() * 5;
        if (Math.random() < (lvl.grenades ?? (0.35 + lvl.jumpRate * 0.3))) {
          const d = throwDir([ex, ey, ez], tgt.x, tgt.y + 0.2, tgt.z);
          if (d) { input.gren = true; input.throwDir = d; }
        }
      }
      // switch to pistol if primary empty and enemy close
      if (w.mag === 0 && p.cur === 0 && dist < 15 && p.weapons[1]) input.swap = !p.swapHeld;

      if (now >= this.retreatUntil && this.goalKind !== 'chase') {
        // combat movement: strafe + range keeping + random jumps
        this.strafeT -= dt;
        if (this.strafeT <= 0) { this.strafeDir = -this.strafeDir; this.strafeT = 0.35 + Math.random() * 0.9; }
        const pref = PREF_DIST[w.id] || 18;
        let fwd = dist > pref + 4 ? 1 : dist < pref - 4 ? -0.8 : 0;
        input.fwd = fwd; input.strafe = this.strafeDir * (w.id === 'sniper' && input.zoom ? 0.4 : 1);
        this.jumpCd -= dt;
        if (this.jumpCd <= 0 && Math.random() < lvl.jumpRate * dt * 3) { input.jump = true; this.jumpCd = 0.9; }
      }
    } else if (this.alertYaw != null) {
      const dy = angDiff(this.alertYaw, p.yaw);
      p.yaw += Math.max(-lvl.turn * dt, Math.min(lvl.turn * dt, dy));
      if (Math.abs(dy) < 0.1) this.alertYaw = null;
    }

    // path following
    const nav = g.nav;
    if (this.path && this.pi < this.path.length && (!(tgt && this.visible) || this.goalKind === 'chase' || now < this.retreatUntil)) {
      let n = this.path[this.pi];
      let dx = nav.x[n] - p.x, dz = nav.z[n] - p.z;
      while (Math.hypot(dx, dz) < 0.55 && Math.abs(nav.y[n] - p.y) < 1.2) {
        this.pi++;
        if (this.pi >= this.path.length) { this.path = null; break; }
        n = this.path[this.pi]; dx = nav.x[n] - p.x; dz = nav.z[n] - p.z;
      }
      if (this.path) {
        // look ahead a couple of nodes for smoother motion
        const la = this.path[Math.min(this.pi + 2, this.path.length - 1)];
        if (Math.abs(nav.y[la] - p.y) < 0.7) { dx = (dx + (nav.x[la] - p.x)) / 2; dz = (dz + (nav.z[la] - p.z)) / 2; }
        const l = Math.hypot(dx, dz) || 1;
        moveX = dx / l; moveZ = dz / l;
        if (!(tgt && this.visible)) {
          const wantYaw = Math.atan2(-moveX, -moveZ);
          const dy = angDiff(wantYaw, p.yaw);
          p.yaw += Math.max(-lvl.turn * 0.7 * dt, Math.min(lvl.turn * 0.7 * dt, dy));
          p.pitch *= 0.9;
        }
        const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
        input.fwd = -(moveX * sy + moveZ * cy);
        input.strafe = moveX * cy - moveZ * sy;
      }
    }
    if (!(tgt && this.visible) && this.path && input.fwd > 0.6) input.sprint = true;
    if ((!(tgt && this.visible) || now < this.retreatUntil) && p.hp < p.maxHp * 0.5 && p.medkits > 0) input.med = true;
    if (!(tgt && this.visible) && w.mag < WEAPONS[w.id].mag * 0.5) input.reload = true;
    if (!(tgt && this.visible) && p.cur !== 0 && p.weapons[0].mag > 0) input.swap = !p.swapHeld;

    // stuck detection
    this.stuckT += dt;
    if (this.stuckT > 1.0) {
      const moved = Math.hypot(p.x - this.stuckX, p.z - this.stuckZ);
      const wants = Math.hypot(input.fwd, input.strafe) > 0.3;
      if (wants && moved < 0.6) {
        this.stuckN++;
        input.jump = true;
        this.repathT = 0;
        if (this.stuckN > 2) { this.path = null; this.huntT = 0; this.goalKind = null; this.stuckN = 0; }
      } else this.stuckN = 0;
      this.stuckT = 0; this.stuckX = p.x; this.stuckZ = p.z;
    }
    p.input = input;
  }
}
