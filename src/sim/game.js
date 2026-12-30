// Authoritative game simulation. Runs in the host's browser (or locally for solo play).
import {
  TICK, EYE_H, CROUCH_EYE, CROUCH_H, PLAYER_R, PLAYER_H, RESPAWN_TIME, SPAWN_PROTECT, REGEN_DELAY, REGEN_RATE,
  MAX_HP, DEFAULT_KILL_TARGET, DROP_TOWARD_CENTER, SPRINT_SPEED, MEDKIT_MAX, STREAK_REWARDS, BOT_LEVELS, BOT_NAMES, TEAMS, DUAL_WIELD_AT, COMMANDS, EMOTES,
} from './constants.js';
import { WEAPONS, PRIMARIES, ALL_GUNS, PICKUP_MAGS, DROP_MAGS, makeWeaponState, defaultLoadout, loadoutFor, isPSG, damageFalloff, forwardFrom, weaponTick } from './weapons.js';
export const PSG = { hp: 500, dmg: 2, speed: 1.25 };
import { World, rayAABB } from './world.js';
import { movePlayer } from './movement.js';
import { NavGraph } from './nav.js';
import { getMap } from './maps.js';
import { botUpdate } from './bot.js';
import { dropStep, makeHeli, DROP_NAME, HELI_ALT, heliPos } from './drop.js';
import { initGadgets, resetPlayerGadgets, useGadget, stepGadgets, streakReward, entities, shootables, explode, STREAK_ITEMS, GREN_MAX, GREN_REGEN } from './gadgets.js';
import { initVehicles, startRide, stepVehicles, vehicleEnts, botInsertion, INSERTIONS, vehicleFire, samplePath } from './vehicles.js';

const navCache = new Map();
export function getNav(key, world) {
  if (!navCache.has(key)) { if (navCache.size > 1) navCache.delete(navCache.keys().next().value); navCache.set(key, new NavGraph(world)); }
  return navCache.get(key);
}

export function makePickups(map, world) {
  return map.pickups.map((pk, i) => ({
    ...pk, i,
    y: world.groundBelow(pk.x, (pk.y ?? 100) + 0.5, pk.z, 0.1),
    active: true, respawnAt: 0,
  }));
}

export function spawnZonesFor(team, teamCount) {
  if (teamCount > 4) return [0, 1, 2, 3];   // free-for-all: spawn anywhere (the spawn picker keeps you away from enemies)
  if (teamCount === 2) return team === 0 ? [0, 3] : [1, 2];
  return [team];
}

export class Game {
  // ffa: free-for-all (every player is their own team; `teams` = max players). timeLimit: seconds (0 = none).
  // killTarget 0 = no kill limit (needs a time limit).
  constructor({ mapId = 'foundry', seed = 1, mapSize = 'large', teams = 2, killTarget = DEFAULT_KILL_TARGET, botLevel = 'hard', timeLimit = 0, ffa = false } = {}) {
    this.map = getMap(mapId, seed, mapSize);
    this.seed = seed; this.mapSize = this.map.size;
    this.mapId = mapId;
    this.world = new World(this.map);
    this.teamCount = teams;
    this.ffa = !!ffa;
    this.timeLimit = timeLimit || 0;
    this.killTarget = killTarget;
    this.botLevel = botLevel;
    this.players = new Map();
    this.teamScores = new Array(teams).fill(0);
    this.time = 0;
    this.acc = 0;
    this.events = [];
    this.over = false;
    this.winner = -1;
    this.pickups = makePickups(this.map, this.world);
    this.nav = null;
    this.nextId = 1;
    this.usedNames = new Set();
    initGadgets(this);
    initVehicles(this);
    this.helis = {};
  }

  // fraction of a tick elapsed since the last step (for render interpolation)
  get alpha() { return this.acc / TICK; }
  get timeLeft() { return this.timeLimit ? Math.max(0, this.timeLimit - this.time) : null; }
  get ents() { return entities(this).concat(vehicleEnts(this)); }
  // exact pose of a heli / vehicle at render time (matches the interpolated player positions => no drift)
  entPose(kind, id) {
    const t = this.time - TICK + this.alpha * TICK;
    if (kind === 'h') { const h = Object.values(this.helis).find(x => x.id === id); if (h) { const s = heliPos(h, t); return { x: s.x, y: s.y, z: s.z, yaw: h.yaw, ramp: s.ramp }; } }
    else { const v = this.vehicles.find(x => x.id === id); if (v && v.phase === 'auto') { const s = samplePath(v, t); return { x: s.x, y: s.y, z: s.z, yaw: s.yaw }; } }
    return null;
  }
  explodeAt(x, y, z, r, dmg, owner, wid) { explode(this, x, y, z, r, dmg, owner, wid); }
  setInsertion(id, k) { const p = this.players.get(id); if (p && INSERTIONS.some(i => i.id === k)) p.insertion = k; }
  inWater(p) { for (const w of this.map.water || []) if (p.x > w.minX && p.x < w.maxX && p.z > w.minZ && p.z < w.maxZ && p.y < w.y - 0.2) return true; return false; }
  revealedFor(team) { return this.revealed[team]; }

  ensureNav() { if (!this.nav) this.nav = getNav(this.map.key, this.world); return this.nav; }

  addPlayer({ id, name, team, isBot = false, ctrl, aimAssist = false }) {
    if (id == null) id = 'p' + (this.nextId++);
    const lvl = BOT_LEVELS[this.botLevel] || BOT_LEVELS.hard;
    const p = {
      id, name, team, isBot, ctrl: ctrl || (isBot ? 'bot' : 'local'), aimAssist,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, onGround: false,
      maxHp: isBot ? lvl.hp : MAX_HP, hp: 0, shield: 0, alive: false, respawnAt: this.time + 0.2,
      protectUntil: 0, weapons: defaultLoadout(), cur: 0, fireHeld: false, swapHeld: false, swapUntil: 0, zoom: false,
      kills: 0, deaths: 0, streak: 0, bestStreak: 0, dmg: 0, heads: 0,
      power: { speed: 0, damage: 0, rapid: 0 }, lastHurt: -99, lastAttacker: null,
      hist: [], input: { fwd: 0, strafe: 0, jump: false, fire: false, reload: false, swap: false, zoom: false },
      firedAt: -1, bot: null, rtt: 0,
      psg: !isBot && isPSG(name), inv: { uav: 0, drone: 0, airstrike: 0, nuke: 0 },
    };
    if (p.psg) p.maxHp = PSG.hp;
    if (isBot) this.ensureNav();
    this.players.set(id, p);
    this.events.push({ type: 'join', id, name, team, isBot });
    return p;
  }

  addBot(team) {
    let name;
    for (let k = 0; k < 100; k++) {
      name = BOT_NAMES[(Math.random() * BOT_NAMES.length) | 0];
      if (!this.usedNames.has(name)) break;
    }
    this.usedNames.add(name);
    return this.addPlayer({ name: name + ' [BOT]', team, isBot: true });
  }

  removePlayer(id) {
    if (this.players.delete(id)) this.events.push({ type: 'leave', id });
  }

  // Fill each team with bots up to teamSize.
  fillBots(teamSize) {
    if (this.ffa) {   // one player per colour; empty colours get a bot
      for (let t = 0; t < this.teamCount; t++) if (![...this.players.values()].some(p => p.team === t)) this.addBot(t);
      return;
    }
    for (let t = 0; t < this.teamCount; t++) {
      const n = [...this.players.values()].filter(p => p.team === t).length;
      for (let k = n; k < teamSize; k++) this.addBot(t);
    }
  }

  update(dt) {
    this.acc += Math.min(dt, 0.25);
    let steps = 0;
    while (this.acc >= TICK && steps < 8) { this.step(TICK); this.acc -= TICK; steps++; }
    if (steps >= 8) this.acc = 0;
  }

  step(dt) {
    for (const p of this.players.values()) { p.px = p.x; p.py = p.y; p.pz = p.z; p.pyaw = p.yaw; }
    this.pathBudget = 2;   // bot path searches allowed this tick (spreads A* work out => no frame hitches)
    this.time += dt;
    const now = this.time;
    for (const p of this.players.values()) {
      if (!p.alive) {
        if (!this.over && now >= p.respawnAt) this.spawn(p);
        continue;
      }
      if (p.ctrl === 'bot') {
        if (this.over) p.input = { fwd: 0, strafe: 0 };
        else botUpdate(this, p, dt);
      }
      if (p.ctrl === 'local' || p.ctrl === 'bot') {
        const inp = p.input;
        // sprint: forward only, not while aiming/firing/crouched
        p.sprint = !!inp.sprint && (inp.fwd || 0) > 0.5 && !inp.zoom && !inp.fire && !p.crouch && p.onGround;
        const speedMul = (p.psg ? PSG.speed : 1) * (p.power.speed > now ? 1.4 : 1) * (inp.zoom ? 0.7 : 1) * (this.inWater(p) ? 0.72 : 1) * (p.sprint ? SPRINT_SPEED : 1);
        let canShoot = !p.ride || (p.ride.phase === 'drive' && p.ride.kind !== 'boat');   // one hand on the wheel, one on the gun
        if (p.ride && p.ride.phase === 'drive' && (p.ride.kind === 'boat' ? inp.fire : inp.vfire) && !this.over) {
          const v = this.vehicles.find(x => x.id === p.ride.id);
          if (v) vehicleFire(this, v, p, forwardFrom(p.yaw, p.pitch), p.aimPoint);
        }
        if (p.drop) {
          canShoot = dropStep(this.world, p, inp, now, dt, this.helis[p.id], speedMul);
          if (p.chuteEv) { p.chuteEv = false; this.events.push({ type: 'chute', id: p.id }); }
        } else if (!p.ride) movePlayer(this.world, p, inp.fwd || 0, inp.strafe || 0, !!inp.jump, dt, speedMul, !!inp.crouch);
        const w = p.weapons[p.cur];
        p.zoom = !!inp.zoom && now >= (p.swapUntil || 0) && !w.reloadUntil;
        if (!this.over && canShoot) {
          let aim = forwardFrom(p.yaw, p.pitch);
          if (p.aimAssist) aim = this.assistAim(p, aim);
          const res = weaponTick(p, now, inp, aim);
          inp.slot = null;      // one-shot (latched until a tick consumes it)
          inp.reload = false;   // one-shot (latched by the client until a tick consumes it)
          if (res) this.fireShot(p, this.eye(p), res.pellets, res.weapon, 0);
          // gadget taps are latched until a tick consumes them
          if (inp.gren) { useGadget(this, p, 'gren', inp.throwDir || aim); inp.gren = false; }
          if (inp.cam) { useGadget(this, p, 'cam', forwardFrom(p.yaw, p.pitch)); inp.cam = false; }
          if (inp.xray) { useGadget(this, p, 'xray'); inp.xray = false; }
          if (inp.med) { useGadget(this, p, 'med'); inp.med = false; }
          if (inp.use) { useGadget(this, p, inp.use); inp.use = null; }
          if (inp.dropItem) { this.dropItem(p, inp.dropItem); inp.dropItem = null; }
          if (inp.cmd) { this.command(p, inp.cmd, forwardFrom(p.yaw, p.pitch)); inp.cmd = null; }
          if (inp.emote) { this.emote(p, inp.emote); inp.emote = null; }
        }
      }
      // regen
      if (p.hp < p.maxHp && now - p.lastHurt > REGEN_DELAY) p.hp = Math.min(p.maxHp, p.hp + REGEN_RATE * dt);
      if (!this.over) this.checkPickups(p);
    }
    for (const p of this.players.values()) if (p.landed) { p.landed = false; p.protectUntil = Math.min(p.protectUntil, this.time + 1.5); this.events.push({ type: 'land', id: p.id, x: +p.x.toFixed(1), y: +p.y.toFixed(1), z: +p.z.toFixed(1) }); }
    stepGadgets(this, dt);
    stepVehicles(this, dt);
    if (!this.over && this.timeLimit && this.time >= this.timeLimit) this.endByTime();
    if (this.timers && this.timers.length) {
      const due = this.timers.filter(t => t.at <= now);
      this.timers = this.timers.filter(t => t.at > now);
      for (const t of due) t.fn();
    }
    for (const pk of this.pickups) {
      if (!pk.active && now >= pk.respawnAt) { pk.active = true; this.events.push({ type: 'pkup', i: pk.i, active: true }); }
      else if (pk.dropped && pk.active && !pk.left) { const q = this.players.get(pk.by); if (!q || !q.alive || Math.hypot(q.x - pk.x, q.z - pk.z) > 2.2) pk.left = true; }
      if (pk.dropped && pk.active && now >= pk.expires) { pk.active = false; this.events.push({ type: 'pkup', i: pk.i, active: false }); }
    }
    // position history for lag compensation
    for (const p of this.players.values()) {
      p.hist.push(now, p.x, p.y, p.z);
      if (p.hist.length > 4 * 48) p.hist.splice(0, 4);
    }
  }

  eye(p) { return [p.x, p.y + (p.crouch ? CROUCH_EYE : EYE_H), p.z]; }

  posAt(p, t) {
    const h = p.hist;
    if (!h.length || t >= h[h.length - 4]) return [p.x, p.y, p.z];
    for (let i = h.length - 8; i >= 0; i -= 4) {
      if (h[i] <= t) {
        const a = (t - h[i]) / Math.max(1e-6, h[i + 4] - h[i]);
        return [h[i + 1] + (h[i + 5] - h[i + 1]) * a, h[i + 2] + (h[i + 6] - h[i + 2]) * a, h[i + 3] + (h[i + 7] - h[i + 3]) * a];
      }
    }
    return [h[1], h[2], h[3]];
  }

  // Simple vertical (and slight horizontal) aim assist for keyboard players.
  assistAim(p, aim) {
    const eye = this.eye(p);
    let best = null, bestAng = 0.09;
    for (const q of this.players.values()) {
      if (!q.alive || q.team === p.team) continue;
      const tx = q.x - eye[0], tz = q.z - eye[2];
      const dist = Math.hypot(tx, tz);
      if (dist > 90 || dist < 0.5) continue;
      const yawTo = Math.atan2(-tx, -tz);
      let dy = yawTo - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const ang = Math.abs(dy) * Math.min(1, 8 / Math.max(dist, 1)) + Math.abs(dy) * 0.5;
      if (Math.abs(dy) < Math.max(0.035, Math.min(0.12, 1.2 / dist)) && ang < bestAng + 1) {
        const ty = q.y + 1.2;
        if (!this.world.los(eye[0], eye[1], eye[2], q.x, ty, q.z)) continue;
        if (!best || ang < bestAng) { best = { yaw: yawTo, pitch: Math.atan2(ty - eye[1], dist), dy }; bestAng = ang; }
      }
    }
    if (!best) return aim;
    const yaw = Math.abs(best.dy) < 0.05 ? best.yaw : p.yaw;
    return forwardFrom(yaw, best.pitch);
  }

  /**
   * Resolve a (possibly multi-pellet) shot. rewind: seconds to rewind targets (lag compensation).
   */
  fireShot(p, origin, pellets, weaponId, rewind, src) {
    const def = WEAPONS[weaponId];
    if (!def) return;
    if (!src) { p.protectUntil = 0; p.firedAt = this.time; }
    const shoot = shootables(this).filter(s => s.team !== p.team);
    const [ox, oy, oz] = origin;
    const tRewind = this.time - Math.min(Math.max(rewind, 0), 0.35);
    const targets = [];
    for (const q of this.players.values()) {
      if (!q.alive || q === p) continue;
      const pos = rewind > 0 ? this.posAt(q, tRewind) : [q.x, q.y, q.z];
      targets.push({ q, pos, h: q.crouch ? CROUCH_H : PLAYER_H });
    }
    const dmgMap = new Map();
    const ends = [];
    for (const d of pellets) {
      const wr = this.world.raycast(ox, oy, oz, d[0], d[1], d[2], def.range);
      let best = wr.t, hitQ = null, head = false;
      for (const { q, pos, h } of targets) {
        const r = PLAYER_R + 0.05;
        const t = rayAABB(ox, oy, oz, d[0], d[1], d[2], pos[0] - r, pos[1], pos[2] - r, pos[0] + r, pos[1] + h, pos[2] + r);
        if (t >= 0 && t < best) { best = t; hitQ = q; head = (oy + d[1] * t) > pos[1] + h - 0.38; }
      }
      let hitE = null;
      for (const s of shoot) {
        const e = s.e;
        const t = rayAABB(ox, oy, oz, d[0], d[1], d[2], e.x - s.r, e.y + s.h0, e.z - s.r, e.x + s.r, e.y + s.h1, e.z + s.r);
        if (t >= 0 && t < best) { best = t; hitE = e; hitQ = null; }
      }
      if (hitE) hitE.hp -= def.dmg * damageFalloff(def, best);
      const end = [ox + d[0] * best, oy + d[1] * best, oz + d[2] * best];
      ends.push([+end[0].toFixed(2), +end[1].toFixed(2), +end[2].toFixed(2), hitQ ? (hitQ.team === p.team ? 0 : 2) : (hitE || wr.hit ? 1 : 0)]);
      if (hitQ && hitQ.team !== p.team) {
        let dmg = def.dmg * damageFalloff(def, best) * (head ? def.head : 1);
        const e = dmgMap.get(hitQ) || { dmg: 0, head: false };
        e.dmg += dmg; e.head = e.head || head;
        dmgMap.set(hitQ, e);
      }
    }
    this.events.push({ type: 'shot', s: p.id, w: weaponId, o: [+ox.toFixed(2), +oy.toFixed(2), +oz.toFixed(2)], e: ends, src });
    for (const [q, e] of dmgMap) this.damage(q, p, e.dmg, weaponId, e.head);
  }

  damage(target, attacker, amount, weaponId, head) {
    if (!target.alive || this.over) return;
    if (this.time < target.protectUntil) return;
    if (attacker && attacker.team === target.team && attacker !== target) return;
    if (attacker && attacker.power.damage > this.time) amount *= 1.5;
    if (attacker && attacker.psg) amount *= PSG.dmg;
    if (target.ride) return;   // in a vehicle insertion: can't be hit until you jump out
    amount = Math.round(amount);
    let rest = amount;
    if (target.shield > 0) { const a = Math.min(target.shield, rest); target.shield -= a; rest -= a; }
    target.hp -= rest;
    target.lastHurt = this.time;
    target.lastAttacker = attacker ? attacker.id : null;
    if (attacker) { attacker.dmg += amount; if (head) attacker.heads++; }
    this.events.push({ type: 'hit', t: target.id, a: attacker ? attacker.id : null, d: amount, h: head, ax: attacker ? +attacker.x.toFixed(1) : 0, az: attacker ? +attacker.z.toFixed(1) : 0 });
    if (target.bot && attacker) target.bot.onHurt(attacker);
    if (target.hp <= 0) this.kill(target, attacker, weaponId, head);
  }

  kill(victim, killer, weaponId, head) {
    victim.alive = false;
    victim.hp = 0;
    victim.ride = null;
    victim.killedBy = killer && killer !== victim ? killer.id : null;
    victim.deaths++;
    victim.streak = 0;
    victim.shield = 0;
    victim.power = { speed: 0, damage: 0, rapid: 0 };
    victim.respawnAt = this.time + RESPAWN_TIME;
    const m = killer && killer !== victim ? Math.round(Math.hypot(killer.x - victim.x, killer.y - victim.y, killer.z - victim.z)) : null;   // kill distance (kill feed)
    this.events.push({ type: 'kill', k: killer ? killer.id : null, v: victim.id, w: weaponId, h: head, m });
    if (killer && killer !== victim) {
      killer.kills++;
      killer.streak++;
      killer.bestStreak = Math.max(killer.bestStreak, killer.streak);
      this.teamScores[killer.team]++;
      if (killer.isBot && Math.random() < 0.12) this.later(0.6, () => this.emote(killer, ['lol', 'ez', 'gg', 'dance', 'fire'][(Math.random() * 5) | 0]));
      if (!this.nuking) for (const r of STREAK_REWARDS) if (r.streak === killer.streak) this.grantPower(killer, r);
      this.updateDual();
      if (this.killTarget > 0 && this.teamScores[killer.team] >= this.killTarget && !this.over) {
        this.over = true;
        this.winner = killer.team;
        this.events.push({ type: 'over', winner: killer.team, scores: this.teamScores.slice() });
      }
    }
  }

  // Time's up: highest score wins (ties are broken by fewer deaths).
  endByTime() {
    const deaths = t => [...this.players.values()].filter(p => p.team === t).reduce((a, p) => a + p.deaths, 0);
    let w = 0;
    for (let t = 1; t < this.teamCount; t++) if (this.teamScores[t] > this.teamScores[w] || (this.teamScores[t] === this.teamScores[w] && deaths(t) < deaths(w))) w = t;
    this.over = true; this.winner = w;
    this.events.push({ type: 'over', winner: w, scores: this.teamScores.slice(), time: true });
  }

  // Dual wield goes to the top fragger once any team is within DUAL_WIELD_AT kills of winning.
  updateDual() {
    const near = this.killTarget > 0 ? Math.max(...this.teamScores) >= this.killTarget - DUAL_WIELD_AT : (this.timeLeft != null && this.timeLeft < 60);
    if (this.over || !near) return;
    let top = null;
    for (const q of this.players.values()) if (!top || q.kills > top.kills) top = q;
    const cur = this.dualId ? this.players.get(this.dualId) : null;
    if (top && top !== cur && (!cur || top.kills > cur.kills)) {
      if (cur) cur.dual = false;
      top.dual = true;
      this.dualId = top.id;
      this.events.push({ type: 'dual', id: top.id });
    }
  }

  // Team command (comms wheel). Bots react to backup/follow/spotted/medic requests.
  command(p, c, aim) {
    const def = COMMANDS.find(x => x.id === c);
    if (!def || !p) return;
    if (this.time < (p.cmdCd || 0)) return;
    p.cmdCd = this.time + 1.2;
    let x = p.x, y = p.y, z = p.z;
    if (c === 'spotted' && aim) {
      const e = this.eye(p);
      const r = this.world.raycast(e[0], e[1], e[2], aim[0], aim[1], aim[2], 120);
      x = e[0] + aim[0] * r.t; y = e[1] + aim[1] * r.t; z = e[2] + aim[2] * r.t;
    }
    this.events.push({ type: 'cmd', id: p.id, team: p.team, c, x: +x.toFixed(1), y: +y.toFixed(1), z: +z.toFixed(1) });
    if (['backup', 'follow', 'spotted', 'medic'].includes(c)) {
      const bots = [...this.players.values()].filter(q => q.isBot && q.alive && q.team === p.team && q !== p)
        .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, c === 'backup' ? 3 : 2);
      for (const b of bots) b.order = { x, y, z, until: this.time + (c === 'follow' ? 20 : 12), follow: c === 'follow' ? p.id : null };
      if (bots.length) this.later(0.8 + Math.random() * 0.6, () => this.command(bots[0], 'omw'));
    }
    if (c === 'nuke') {
      const b = [...this.players.values()].find(q => q.isBot && q.team === p.team && q !== p);
      if (b) this.later(1, () => this.command(b, 'thanks'));
    }
  }

  emote(p, e) {
    if (!p || !EMOTES.find(x => x.id === e) || this.time < (p.emoteCd || 0)) return;
    p.emoteCd = this.time + 1.5;
    this.events.push({ type: 'emote', id: p.id, e });
  }

  later(dt, fn) { (this.timers || (this.timers = [])).push({ at: this.time + dt, fn }); }

  // PSG cheat: permanent damage/speed/rapid-fire, 500 HP, 9 grenades (fast refill), 3 medkits, every streak gadget each life
  psgBuff(p) {
    p.maxHp = p.hp = PSG.hp;
    p.power = { speed: 1e9, damage: 1e9, rapid: 1e9 };
    p.gren = p.grenMax = 9; p.medkits = MEDKIT_MAX;
    for (const k of STREAK_ITEMS) p.inv[k] = Math.max(p.inv[k] || 0, 1);
  }

  healthSurge(p) { p.hp = p.maxHp; p.lastHurt = -99; p.medkits = Math.min(MEDKIT_MAX, (p.medkits || 0) + 1); }

  grantPower(p, r) {
    const t = this.time;
    if (r.kind === 'speed') p.power.speed = t + r.dur;
    else if (r.kind === 'damage') p.power.damage = t + r.dur;
    else if (r.kind === 'rapid') p.power.rapid = t + r.dur;
    else if (r.kind === 'health') this.healthSurge(p);
    else if (STREAK_ITEMS.includes(r.kind) && !p.isBot) { p.inv[r.kind] = (p.inv[r.kind] || 0) + 1; }
    else streakReward(this, p, r.kind);
    this.events.push({ type: 'power', id: p.id, kind: r.kind, label: r.label, streak: r.streak, stored: STREAK_ITEMS.includes(r.kind) && !p.isBot ? 1 : 0 });
  }

  spawn(p) {
    const zones = spawnZonesFor(p.team, this.teamCount);
    const pts = zones.flatMap(z => this.map.spawns[z]);
    let best = null, bestScore = -1e9;
    for (const s of pts) {
      const y = this.world.groundBelow(s.x, 100, s.z);
      let minD = 90, occupied = false, seen = false;
      for (const q of this.players.values()) {
        if (!q.alive || q === p) continue;
        const d = Math.hypot(q.x - s.x, q.z - s.z);
        if (d < 1.2) occupied = true;
        if (q.team !== p.team) {
          minD = Math.min(minD, d);
          if (d < 60 && this.world.los(q.x, q.y + EYE_H, q.z, s.x, y + 1.2, s.z)) seen = true;
        }
      }
      const score = minD - (occupied ? 1000 : 0) - (seen ? 40 : 0) + Math.random() * 6;
      if (score > bestScore) { bestScore = score; best = { x: s.x + (Math.random() - 0.5) * 3, y, z: s.z + (Math.random() - 0.5) * 3, src: s }; }
    }
    // helicopter insertion: drop point is out toward the middle of the map (spread out). The heli flies
    // in from the base side; the player rides inside, jumps out the back, skydives, then pulls the chute.
    const wantsHeli = (p.isBot ? true : (p.insertion || 'heli') === 'heli');
    const zone = zones.find(zz => this.map.spawns[zz].includes(best.src)) ?? zones[0];
    const baseX = best.x, baseZ = best.z;
    if (wantsHeli) {
      const k = DROP_TOWARD_CENTER;
      for (let tries = 0; tries < 8; tries++) {
        const jx = (Math.random() - 0.5) * 30, jz = (Math.random() - 0.5) * 30;
        const dx = best.x * (1 - k) + jx, dz = best.z * (1 - k) + jz;
        const gy = this.world.groundBelow(dx, 200, dz);
        if (!this.world.collide(dx, gy + 0.05, dz)) { best = { ...best, x: dx, y: gy, z: dz }; break; }
      }
    }
    const dropping = wantsHeli;
    p.jumpDelay = 0; p.seatOff = 0;
    if (dropping) {
      // Squad drops: if your team's helicopter is still inbound, board it (up to 6 aboard, jumping ~0.35s apart).
      // Otherwise a new one launches. Each team flies at its own altitude so helicopters never meet.
      const inbound = Object.values(this.helis).find(h => h.team === p.team && this.time < h.dropAt - 0.6 && (h.riders || 1) < 6);
      if (inbound) {
        inbound.riders = (inbound.riders || 1) + 1;
        p.jumpDelay = 0.35 * (inbound.riders - 1);
        p.seatOff = ((inbound.riders - 1) % 2 ? 1 : -1) * 0.55;
        this.helis[p.id] = inbound;
        best = { ...best, x: inbound.ex, z: inbound.ez, y: inbound.y - HELI_ALT - (p.team % 6) * 10 };
      } else {
        this.helis[p.id] = makeHeli('h' + p.id + '_' + ((p.sq || 0) + 1), p.team, best.x, best.z, best.y, baseX, baseZ, this.time, (p.team % 6) * 10);
        this.helis[p.id].riders = 1;
      }
    }
    Object.assign(p, {
      x: best.x, y: best.y, z: best.z, vx: 0, vy: 0, vz: 0, onGround: !dropping,
      drop: dropping ? 'heli' : null, dropT: this.time, landed: false, chuteAGL: p.isBot ? 20 + Math.random() * 35 : null,
      yaw: dropping ? this.helis[p.id].yaw + Math.PI : Math.atan2(best.x, best.z), pitch: 0,   // in the heli you face the rear ramp
      hp: p.maxHp, shield: 0, alive: true, protectUntil: this.time + SPAWN_PROTECT + (dropping ? 20 : 0),
      cur: 0, swapUntil: 0, lastHurt: -99, hist: [], crouch: false, sq: (p.sq || 0) + 1,
    });
    p.weapons = p.isBot ? botLoadout() : loadoutFor(p);
    resetPlayerGadgets(p);
    if (p.psg) this.psgBuff(p);
    p.ride = null;
    const ins = p.isBot ? botInsertion(this) : (p.insertion || 'heli');
    if (ins !== 'heli' && startRide(this, p, ins, zone)) p.protectUntil = p.ride.until + 1;
    if (p.bot) p.bot.reset();
    const v = p.ride && this.vehicles.find(x => x.id === p.ride.id);
    const hh = p.drop === 'heli' ? this.helis[p.id] : null;
    this.events.push({ type: 'spawn', id: p.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), yaw: p.yaw, sq: p.sq, pu: p.protectUntil, drop: p.drop ? 1 : 0,
      heli: hh ? { ...hh } : null, jd: p.jumpDelay, so: p.seatOff,
      ride: v ? { v: v.id, kind: v.kind, path: v.path.map(q => q.map(n => +n.toFixed(2))), t0: v.t0, dur: v.dur, seat: v.spec.seat, until: p.ride.until, mouth: v.mouth } : null });
  }

  // Drop the item in hand on the ground: { k: 'w', w } a gun (never your last one) or { k: 'g', id } one gadget
  // (grenade, medkit or a stored kill-streak gadget). Anyone can pick it up; it disappears after 60 s.
  dropItem(p, it) {
    if (!p.alive || p.ride || p.drop || !it) return false;
    let item, mag, res;
    if (it.k === 'w') {
      if (!WEAPONS[it.w] || WEAPONS[it.w].hidden) return false;
      const idx = p.weapons.findIndex(w => w.id === it.w);
      if (p.ctrl !== 'remote' && (idx < 0 || p.weapons.length < 2)) return false;
      if (idx >= 0) {
        if (p.weapons.length < 2) return false;
        mag = p.weapons[idx].mag; res = p.weapons[idx].reserve ?? WEAPONS[it.w].mag * DROP_MAGS;
        p.weapons.splice(idx, 1);
        if (p.cur >= p.weapons.length || p.cur === idx) p.cur = 0; else if (p.cur > idx) p.cur--;
        p.swapUntil = this.time + 0.3;
      }
      item = it.w;
      if (res == null) { mag = WEAPONS[it.w].mag; res = WEAPONS[it.w].mag * DROP_MAGS; }
    } else if (it.id === 'gren') { if (!(p.gren > 0)) return false; p.gren--; if (!p.grenRegen) p.grenRegen = this.time + GREN_REGEN; item = 'gren'; }
    else if (it.id === 'med') { if (!(p.medkits > 0)) return false; p.medkits--; item = 'med'; }
    else if (STREAK_ITEMS.includes(it.id)) { if (!(p.inv[it.id] > 0)) return false; p.inv[it.id]--; item = it.id; }
    else return false;
    // a little in front of you, on the ground (not inside a wall)
    let x = p.x, z = p.z;
    for (const da of [0, 0.8, -0.8, 1.6, -1.6, Math.PI]) {
      const fx = -Math.sin(p.yaw + da), fz = -Math.cos(p.yaw + da);
      if (!this.world.collide(p.x + fx * 1.6, p.y + 0.3, p.z + fz * 1.6, 0.3, 1)) { x = p.x + fx * 1.6; z = p.z + fz * 1.6; break; }
    }
    const pk = { kind: 'drop', item, mag, res, x: +x.toFixed(2), z: +z.toFixed(2), y: this.world.groundBelow(x, p.y + 1, z, 0.1), i: this.pickups.length, active: true, respawnAt: Infinity, dropped: true, expires: this.time + 60, armAt: this.time + 0.8, by: p.id };
    this.pickups.push(pk);
    this.events.push({ type: 'dropped', id: p.id, pk: { kind: pk.kind, item, mag, res, x: pk.x, y: pk.y, z: pk.z, i: pk.i } });
    return true;
  }

  checkPickups(p) {
    for (const pk of this.pickups) {
      if (!pk.active) continue;
      if (Math.abs(p.x - pk.x) > 1.3 || Math.abs(p.z - pk.z) > 1.3 || Math.abs(p.y - pk.y) > 1.6) continue;
      if (pk.kind === 'drop') {
        if (pk.by === p.id && !pk.left) continue;   // the dropper has to walk away first (see stepDrops)
        const it = pk.item;
        if (WEAPONS[it]) {
          const has = p.weapons.findIndex(w => w.id === it);
          if (has >= 0) {   // same gun: take its rounds as spare ammo
            const w = p.weapons[has];
            if (w.reserve == null) { if (w.mag >= WEAPONS[it].mag) continue; w.mag = WEAPONS[it].mag; }
            else w.reserve += (pk.mag || 0) + (pk.res || 0);
          }
          else if (p.weapons.length < (p.isBot ? 2 : ALL_GUNS.length)) { if (p.ctrl !== 'remote') p.weapons.push({ ...makeWeaponState(it), mag: pk.mag ?? WEAPONS[it].mag, reserve: pk.res ?? WEAPONS[it].mag * DROP_MAGS }); }
          else continue;                                          // gun slots full: drop one first (Z)
        } else if (it === 'gren') { if ((p.gren || 0) >= (p.grenMax || GREN_MAX)) continue; p.gren = (p.gren || 0) + 1; }
        else if (it === 'med') { if ((p.medkits || 0) >= MEDKIT_MAX) continue; p.medkits = (p.medkits || 0) + 1; }
        else if (STREAK_ITEMS.includes(it)) { if (p.isBot) continue; p.inv[it] = (p.inv[it] || 0) + 1; }
        pk.active = false;
        const got = WEAPONS[it] ? p.weapons.find(w => w.id === it) : null;
        this.events.push({ type: 'pickup', id: p.id, i: pk.i, kind: 'drop', item: it, mag: got && p.ctrl !== 'remote' ? got.mag : pk.mag, res: got && p.ctrl !== 'remote' ? got.reserve : pk.res, add: (pk.mag || 0) + (pk.res || 0) });
        this.events.push({ type: 'pkup', i: pk.i, active: false });
        continue;
      }
      if (pk.kind === 'health') {
        if (p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + 50);
        else if ((p.medkits || 0) < MEDKIT_MAX) p.medkits = (p.medkits || 0) + 1;
        else continue;
      } else if (pk.kind === 'power') {
        if (pk.p === 'damage') p.power.damage = this.time + 15;
        else if (pk.p === 'speed') p.power.speed = this.time + 15;
        else this.healthSurge(p);
      } else {
        const has = p.weapons.findIndex(w => w.id === pk.w), max = WEAPONS[pk.w].mag, full = max * PICKUP_MAGS;
        if (has >= 0) {   // same gun again: ammo refill
          const w = p.weapons[has];
          if (w.mag >= max && (w.reserve == null || w.reserve >= full)) continue;
          w.mag = max; if (w.reserve != null) w.reserve = Math.max(w.reserve, full);
        } else if (p.ctrl !== 'remote') {
          // a new kind of gun goes into a free slot (you can carry one of each); bots carry two and swap their primary
          const ws = makeWeaponState(pk.w, !p.isBot && !p.psg);   // picked-up guns have finite ammo
          if (p.isBot) { p.weapons[0] = ws; p.cur = 0; } else { p.weapons.push(ws); p.cur = p.weapons.length - 1; }
          p.swapUntil = this.time + 0.3;
        }
      }
      pk.active = false;
      pk.respawnAt = this.time + (pk.kind === 'health' ? 15 : pk.kind === 'power' ? 35 : 20);
      const ws = pk.kind === 'weapon' ? p.weapons.find(w => w.id === pk.w) : null;
      this.events.push({ type: 'pickup', id: p.id, i: pk.i, kind: pk.kind, w: pk.w, p: pk.p, ...(ws ? { mag: ws.mag, res: ws.reserve } : {}) });
      this.events.push({ type: 'pkup', i: pk.i, active: false });
    }
  }

  // ---- networking hooks (host side) ----
  applyRemoteState(id, s) {
    const p = this.players.get(id);
    if (!p || p.ctrl !== 'remote' || !p.alive || (s.sq != null && s.sq !== p.sq)) return;
    if (p.ride) {
      p.yaw = s.yaw; p.pitch = s.pitch; p.zoom = false;
      const v = this.vehicles.find(x => x.id === p.ride.id);
      if (v && v.phase === 'drive' && s.vx != null) {  // the client drives its own vehicle
        if (Math.hypot(s.x - v.x, s.z - v.z) < 15) { v.x = s.x; v.z = s.z; v.y = s.y - v.spec.seat; }
        if (s.vh != null) v.yaw = s.vh;
      }
      return;
    }
    // light sanity: ignore absurd teleports (except shortly after spawn)
    const jump = Math.hypot(s.x - p.x, s.z - p.z);
    if (jump > 12 && this.time - (p.protectUntil - SPAWN_PROTECT) > 1) return;
    p.x = s.x; p.y = s.y; p.z = s.z; p.vx = s.vx || 0; p.vz = s.vz || 0; p.vy = s.vy || 0;
    p.yaw = s.yaw; p.pitch = s.pitch; p.onGround = !!s.g;
    p.zoom = !!s.zm;
    p.crouch = !!s.c;
    p.drop = DROP_NAME[s.dr | 0] || null;
    if (s.w && WEAPONS[s.w]) {
      if (p.weapons[p.cur].id !== s.w) {
        const idx = p.weapons.findIndex(w => w.id === s.w);
        if (idx >= 0) p.cur = idx; else if (p.weapons.length < ALL_GUNS.length) { p.weapons.push(makeWeaponState(s.w)); p.cur = p.weapons.length - 1; } else { p.weapons[0] = makeWeaponState(s.w); p.cur = 0; }
      }
    }
  }

  remoteFire(id, msg) {
    const p = this.players.get(id);
    if (!p || !p.alive || this.over) return;
    const def = WEAPONS[msg.w];
    if (!def || !Array.isArray(msg.d)) return;
    // rate limit
    const minGap = def.rate * (p.power.rapid > this.time ? 0.55 : 1) * 0.7;
    if (p._lastRemoteFire && this.time - p._lastRemoteFire < minGap) return;
    p._lastRemoteFire = this.time;
    const pellets = msg.d.slice(0, def.pellets).map(v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; });
    let o = msg.o;
    const eye = this.eye(p);
    if (!o || Math.hypot(o[0] - eye[0], o[1] - eye[1], o[2] - eye[2]) > 3) o = eye;
    this.fireShot(p, o, pellets, msg.w, (p.rtt || 0) / 2 + 0.1);
  }

  remoteVehicleFire(id, m) {
    const p = this.players.get(id);
    if (!p || !p.ride || p.ride.phase !== 'drive' || !Array.isArray(m.d)) return;
    const v = this.vehicles.find(x => x.id === p.ride.id);
    const l = Math.hypot(m.d[0], m.d[1], m.d[2]) || 1;
    const a = Array.isArray(m.a) && m.a.length === 3 && m.a.every(Number.isFinite) ? m.a : null;
    if (v) vehicleFire(this, v, p, [m.d[0] / l, m.d[1] / l, m.d[2] / l], a);
  }
  remoteDrop(id, m) { const p = this.players.get(id); if (p && m && (m.k === 'w' || m.k === 'g')) this.dropItem(p, m.k === 'w' ? { k: 'w', w: String(m.w) } : { k: 'g', id: String(m.id) }); }
  remoteBail(id) { const p = this.players.get(id); if (p) p.input = { ...(p.input || {}), bail: true }; }

  remoteGadget(id, m) {
    const p = this.players.get(id);
    if (!p || !Array.isArray(m.d)) return;
    const l = Math.hypot(m.d[0], m.d[1], m.d[2]) || 1;
    useGadget(this, p, ['cam', 'xray', 'med', ...STREAK_ITEMS].includes(m.k) ? m.k : 'gren', [m.d[0] / l, m.d[1] / l, m.d[2] / l]);
  }

  drainEvents() { const e = this.events; this.events = []; return e; }

  standings() {
    return [...this.players.values()].map(p => ({
      id: p.id, name: p.name, team: p.team, isBot: p.isBot, kills: p.kills, deaths: p.deaths,
      best: p.bestStreak, dmg: Math.round(p.dmg), heads: p.heads,
    }));
  }
}

function botLoadout() {
  const r = Math.random();
  const prim = r < 0.4 ? 'rifle' : r < 0.65 ? 'smg' : r < 0.85 ? 'shotgun' : 'sniper';
  return [makeWeaponState(prim), makeWeaponState('pistol')];
}

export { TEAMS, PRIMARIES };
