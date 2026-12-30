// Client session: simulates the local player (movement + weapon) for instant response, sends state +
// fire commands to the host, and renders everyone else interpolated from host snapshots.
import { PSG } from '../sim/game.js';
import { World, rayAABB } from '../sim/world.js';
import { getMap } from '../sim/maps.js';
import { makePickups } from '../sim/game.js';
import { movePlayer } from '../sim/movement.js';
import { WEAPONS, defaultLoadout, loadoutFor, isPSG, makeWeaponState, forwardFrom, weaponTick } from '../sim/weapons.js';
import { EYE_H, CROUCH_EYE, CROUCH_H, PLAYER_H, PLAYER_R, MAX_HP, SPRINT_SPEED } from '../sim/constants.js';
import { dropStep, DROP_CODE, DROP_NAME, heliPos } from '../sim/drop.js';
import { P1Controller, HELP, insertionPref, latch } from '../client/input.js';
import { measure, samplePath, driveStep, SPEC } from '../sim/vehicles.js';

const INTERP = 0.1;      // seconds of interpolation delay for remote players
const SEND_HZ = 30;
const now = () => performance.now() / 1000;

export class ClientSession {
  constructor(app, online, link, start) {
    this.app = app; this.online = online; this.link = link;
    this.isClient = true; this.pausable = false;
    this.myId = start.you;
    this.map = getMap(start.mapId, start.seed, start.size);
    this.world = new World(this.map);
    this.pickups = makePickups(this.map, this.world);
    start.pk.forEach((a, i) => { if (this.pickups[i]) this.pickups[i].active = !!a; });
    this.teamScores = start.scores.slice();
    this.killTarget = start.target;
    this.ffa = !!start.ffa; this.timeLimit = start.timeLimit || 0;
    this.teamCount = start.teams;
    this.over = !!start.over; this.winner = start.winner ?? -1;
    this.players = new Map();
    this.snaps = [];
    this.offset = start.time - now();
    this.rtt = 0.05;
    this.alpha = 1;
    this.ents = []; this.nuke = null; this.rv = new Set();
    for (const r of start.roster) this.addPlayer(r);
    this.me = this.players.get(this.myId);
    this.localIds = [this.myId];
    this.ctrl = new P1Controller(app.input, 0);
    this.sendT = 0; this.pingT = 0;
    this.helpText = HELP;
    const { renderer, hud } = app;
    renderer.setViews(this.localIds); renderer.loadMap(this.map); renderer.setPickups(this.pickups);
    hud.setViews(this.localIds, ['']); hud.setMap(this.map);
    this.setInsertion(insertionPref());
  }

  get state() { return this; }
  get time() { return now() + this.offset; }
  get timeLeft() { return this.timeLimit ? Math.max(0, this.timeLimit - this.time) : null; }
  isLocal(id) { return id === this.myId; }
  revealedFor() { return this.rv; }
  // our own heli / insertion vehicle is computed locally from its flight path (no network jitter)
  entPose(kind, id) {
    const me = this.me, t = this.time;
    if (kind === 'h' && me.heli && me.heli.id === id) { const s = heliPos(me.heli, t); return { x: s.x, y: s.y, z: s.z, yaw: me.heli.yaw, ramp: s.ramp }; }
    if (kind !== 'h' && me.ride && me.ride.v === id && me.ride.phase === 'auto') { const s = samplePath(me.ride, t); return { x: s.x, y: s.y, z: s.z, yaw: s.yaw }; }
    return null;
  }
  setInsertion(k) { this.link.send({ t: 'ins', k }); }

  addPlayer(r) {
    if (this.players.has(r.id)) return;
    const p = {
      id: r.id, name: r.name, team: r.team, isBot: r.isBot,
      x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, onGround: true,
      hp: MAX_HP, maxHp: MAX_HP, shield: 0, alive: false, wid: 'rifle', zoom: false, crouch: false,
      kills: 0, deaths: 0, streak: 0, bestStreak: 0, power: { speed: 0, damage: 0, rapid: 0 }, protectUntil: 0,
    };
    if (r.id === this.myId) {
      Object.assign(p, { psg: isPSG(r.name), inv: { uav: 0, drone: 0, airstrike: 0, nuke: 0 } });
      Object.assign(p, { weapons: loadoutFor(p), cur: 0, fireHeld: false, swapHeld: false, swapUntil: 0, sq: 0 });
      delete p.wid;
    }
    this.players.set(r.id, p);
  }

  onMessage(m) {
    switch (m.t) {
      case 'snap': this.onSnap(m); break;
      case 'ev': this.onEvents(m.e); break;
      case 'pong': this.rtt = this.rtt * 0.7 + (now() - m.c) * 0.3; break;
    }
  }

  onSnap(m) {
    const o = m.tm - now();
    // offset tracks the host clock; jumps are smoothed, but never lag more than 0.25s behind
    if (this.snaps.length === 0 || Math.abs(o - this.offset) > 0.25) this.offset = o;
    else this.offset += (o - this.offset) * 0.05;
    const entries = new Map();
    for (const a of m.p) entries.set(a[0], a);
    this.snaps.push({ tm: m.tm, entries });
    if (this.snaps.length > 30) this.snaps.shift();
    this.teamScores = m.sc;
    this.ents = m.en || [];
    this.nuke = m.nk ? { team: m.nk[0], at: m.nk[1] } : (this.nuke && this.nuke.done ? this.nuke : null);
    const me = this.me;
    for (const a of m.p) {
      const p = this.players.get(a[0]);
      if (!p) continue;
      const [, , , , , , hp, shield, alive, w, flags, kills, deaths, streak, best, , , maxHp] = a;
      Object.assign(p, { hp, shield, kills, deaths, streak, bestStreak: best, maxHp });
      if (p === me) {
        if (!alive && me.alive) me.alive = false;
        continue;
      }
      p.alive = !!alive; p.wid = w; p.dual = !!(flags & 128); p.drop = DROP_NAME[(flags >> 11) & 7] || null; p.riding = !!(flags & 1024); p.sprint = !!(flags & 16384);
      p.zoom = !!(flags & 1); p.onGround = !!(flags & 2); p.crouch = !!(flags & 4);
      const t = this.time;
      p.protectUntil = flags & 8 ? t + 1 : 0;
      p.power = { speed: flags & 16 ? t + 1 : 0, damage: flags & 32 ? t + 1 : 0, rapid: flags & 64 ? t + 1 : 0 };
    }
    if (m.me) {
      me.power = { speed: m.me.pw[0], damage: m.me.pw[1], rapid: m.me.pw[2] };
      me.respawnAt = m.me.ra; me.killedBy = m.me.kb; me.protectUntil = m.me.pu;
      [me.gren, me.grenRegen, me.camCd, me.xrayUntil, me.xrayCd, me.medkits, me.healUntil] = m.me.gd || [0, 0, 0, 0, 0, 0, 0];
      this.rv = new Set(m.me.rv || []);
      me.dual = !!m.me.du;
      if (m.me.iv) [me.inv.uav, me.inv.drone, me.inv.airstrike, me.inv.nuke] = m.me.iv;
      me.grenMax = m.me.gm || 0;
    }
  }

  onEvents(evs) {
    const me = this.me;
    const forApp = [];
    for (const e of evs) {
      switch (e.type) {
        case 'shot': if (e.s === this.myId && !e.src) continue; break;
        case 'join': this.addPlayer(e); break;
        case 'leave': this.players.delete(e.id); break;
        case 'spawn':
          if (e.id === this.myId) {
            Object.assign(me, { x: e.x, y: e.y, z: e.z, vx: 0, vy: 0, vz: 0, yaw: e.yaw, pitch: 0, alive: true, onGround: true, crouch: false,
              weapons: loadoutFor(me), cur: 0, swapUntil: 0, sq: e.sq, protectUntil: e.pu, hp: me.maxHp, shield: 0, drop: e.heli ? 'heli' : null, heli: e.heli || null, jumpDelay: e.jd || 0, seatOff: e.so || 0, dropT: this.time, gren: 2, camCd: 0,
              ride: e.ride ? { ...e.ride, cum: measure(e.ride.path), armor: 1 } : null });
          } else {
            const p = this.players.get(e.id);
            if (p) Object.assign(p, { x: e.x, y: e.y, z: e.z, yaw: e.yaw, alive: true, _snapTo: true });
          }
          break;
        case 'kill': {
          const v = this.players.get(e.v);
          if (v) { v.alive = false; v.killedBy = e.k; }
          break;
        }
        case 'pickup':
          if (e.id === this.myId && e.kind === 'drop' && WEAPONS[e.item]) {
            const w = me.weapons.find(x => x.id === e.item);
            if (!w) me.weapons.push({ ...makeWeaponState(e.item), mag: e.mag ?? WEAPONS[e.item].mag, reserve: e.res });
            else if (w.reserve != null) w.reserve += e.add || 0; else w.mag = WEAPONS[e.item].mag;
          }
          if (e.id === this.myId && e.kind === 'weapon') {
            const has = me.weapons.findIndex(w => w.id === e.w);
            if (has >= 0) { const w = me.weapons[has]; w.mag = WEAPONS[e.w].mag; if (w.reserve != null) w.reserve = Math.max(w.reserve, e.res ?? 0); }
            else { me.weapons.push({ ...makeWeaponState(e.w, !me.psg), ...(e.res != null ? { reserve: e.res } : {}) }); me.cur = me.weapons.length - 1; me.swapUntil = this.time + 0.3; }
          }
          break;
        case 'drive': if (e.id === this.myId && me.ride) { me.ride.phase = 'drive'; me.ride.until = e.until; me.vehicle = { kind: e.kind, x: e.x, y: e.y, z: e.z, yaw: e.yaw, speed: 0 }; } break;
        case 'dismount': if (e.id === this.myId) { me.ride = null; me.vehicle = null; Object.assign(me, { x: e.x, y: e.y, z: e.z, vy: 2, onGround: false }); } break;
        case 'pkup': if (this.pickups[e.i]) this.pickups[e.i].active = e.active; break;
        case 'dropped':
          this.pickups[e.pk.i] = { ...e.pk, active: true, dropped: true };
          if (e.id === this.myId && WEAPONS[e.pk.item]) {   // our own gun drop (the host already removed it on its side)
            const idx = me.weapons.findIndex(w => w.id === e.pk.item);
            if (idx >= 0 && me.weapons.length > 1) { me.weapons.splice(idx, 1); me.cur = Math.min(me.cur, me.weapons.length - 1); if (me.cur === idx) me.cur = 0; }
          }
          break;
        case 'nukeboom': this.nuke = { team: e.team, at: this.time, done: true }; break;
        case 'over': this.over = true; this.winner = e.winner; if (e.scores) this.teamScores = e.scores; break;
      }
      forApp.push(e);
    }
    this.app.handleEvents(forApp, this, this);
  }

  // interpolate remote players at (host time - INTERP)
  interpolate() {
    const rt = this.time - INTERP;
    const s = this.snaps;
    if (!s.length) return;
    let a = s[0], b = s[s.length - 1];
    for (let i = s.length - 1; i > 0; i--) { if (s[i - 1].tm <= rt) { a = s[i - 1]; b = s[i]; break; } }
    const span = b.tm - a.tm;
    const k = span > 0 ? Math.max(0, Math.min(1.2, (rt - a.tm) / span)) : 1;
    for (const p of this.players.values()) {
      if (p === this.me) continue;
      const ea = a.entries.get(p.id), eb = b.entries.get(p.id);
      const e1 = eb || ea, e0 = ea || eb;
      if (!e1) continue;
      const far = Math.abs(e1[1] - e0[1]) + Math.abs(e1[3] - e0[3]) > 4;
      const t = far ? 1 : k;
      p.x = e0[1] + (e1[1] - e0[1]) * t; p.y = e0[2] + (e1[2] - e0[2]) * t; p.z = e0[3] + (e1[3] - e0[3]) * t;
      let dy = e1[4] - e0[4]; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      p.yaw = e0[4] + dy * t; p.pitch = e0[5] + (e1[5] - e0[5]) * t;
      p.vx = e1[15]; p.vz = e1[16];
    }
  }

  frame(dt) {
    const me = this.me;
    const t = this.time;
    // the client handles input every frame, so one-shots (grenade, comms, hotbar...) must not be latched across
    // frames here: they'd repeat forever
    const inp = this.ctrl.poll(me, dt);
    this.lastInp = inp;
    if (inp.ins) this.setInsertion(inp.ins);
    if (me.alive && !this.over && !this.inputLocked) {
      // substep movement for stable collisions
      const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
      me.sprint = !!inp.sprint && (inp.fwd || 0) > 0.5 && !inp.zoom && !inp.fire && !me.crouch && me.onGround;
      const speedMul = (me.psg ? PSG.speed : 1) * (me.power.speed > t ? 1.4 : 1) * (inp.zoom ? 0.7 : 1) * (me.sprint ? SPRINT_SPEED : 1);
      let canShoot = true;
      if (me.drop) {
        canShoot = dropStep(this.world, me, inp, t, dt, me.heli, speedMul);
        if (me.chuteEv) { me.chuteEv = false; this.app.handleEvents([{ type: 'chute', id: me.id }], this, this); }
      } else if (me.ride && me.ride.phase === 'drive' && me.vehicle) {
        canShoot = me.vehicle.kind !== 'boat';
        const others = this.ents.filter(e => (e[0] === 'J' || e[0] === 'T' || e[0] === 'B') && Math.hypot(e[2] - me.vehicle.x, e[4] - me.vehicle.z) > 1).map(e => ({ x: e[2], z: e[4], r: e[0] === 'T' ? 2.1 : 1.5 }));
        driveStep(this.world, this.map, me.vehicle, inp, dt, others);
        me.x = me.vehicle.x; me.y = me.vehicle.y + SPEC[me.vehicle.kind].seat; me.z = me.vehicle.z; me.vx = me.vz = 0; me.onGround = true;
        if ((me.vehicle.kind === 'boat' ? inp.fire : inp.vfire) && t >= (this.vfT || 0)) { this.vfT = t + (me.vehicle.kind === 'tank' ? 1.6 : 0.1); 
          let d = forwardFrom(me.yaw, me.pitch);
          if (me.aimPoint) { const ox = me.vehicle.x, oy = me.vehicle.y + (me.vehicle.kind === 'tank' ? 2.4 : 1.9), oz = me.vehicle.z; const a = [me.aimPoint[0] - ox, me.aimPoint[1] - oy, me.aimPoint[2] - oz], l = Math.hypot(...a); if (l > 2) d = a.map(x => x / l); }
          this.link.send({ t: 'vf', d: d.map(v => +v.toFixed(4)), a: me.aimPoint ? me.aimPoint.map(v => +v.toFixed(2)) : undefined }); }
        if (inp.bail) this.link.send({ t: 'bail' });
      } else if (me.ride) {
        canShoot = false;
        const s = samplePath(me.ride, Math.min(t, me.ride.until));
        me.vx = (s.x - me.x) / Math.max(dt, 1e-3); me.vz = (s.z - me.z) / Math.max(dt, 1e-3);
        me.x = s.x; me.y = s.y + me.ride.seat; me.z = s.z; me.onGround = true;
      } else for (let i = 0; i < steps; i++) movePlayer(this.world, me, inp.fwd, inp.strafe, inp.jump && i === 0, dt / steps, speedMul, inp.crouch);
      const w = me.weapons[me.cur];
      me.zoom = !!inp.zoom && t >= (me.swapUntil || 0) && !w.reloadUntil;
      const aim = forwardFrom(me.yaw, me.pitch);
      const res = canShoot ? weaponTick(me, t, inp, aim) : null;
      if (res) this.fire(res);
      const d = aim.map(v => +v.toFixed(4));
      if (inp.gren) this.link.send({ t: 'g', k: 'gren', d });
      if (inp.cam) this.link.send({ t: 'g', k: 'cam', d });
      if (inp.xray) this.link.send({ t: 'g', k: 'xray', d });
      if (inp.med) this.link.send({ t: 'g', k: 'med', d });
      if (inp.use) this.link.send({ t: 'g', k: inp.use, d });
      if (inp.dropItem) this.link.send({ t: 'drop', ...inp.dropItem });
    } else { me.vx = me.vz = 0; me.zoom = false; }
    if (inp.cmd) this.link.send({ t: 'cmd', c: inp.cmd, d: forwardFrom(me.yaw, me.pitch) });
    if (inp.emote) this.link.send({ t: 'emote', e: inp.emote });
    if (me.landed) { me.landed = false; this.app.handleEvents([{ type: 'land', id: me.id, x: me.x, y: me.y, z: me.z }], this, this); }
    this.interpolate();

    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = 1 / SEND_HZ;
      const r2 = v => Math.round(v * 100) / 100;
      this.link.sendU({ t: 'st', sq: me.sq, x: r2(me.x), y: r2(me.y), z: r2(me.z), vx: r2(me.vx), vy: r2(me.vy), vz: r2(me.vz),
        yaw: r2(me.yaw), pitch: r2(me.pitch), g: me.onGround ? 1 : 0, w: me.weapons[me.cur].id, zm: me.zoom ? 1 : 0, c: me.crouch ? 1 : 0, dr: DROP_CODE[me.drop] || 0, ...(me.vehicle ? { vx: 1, vh: +me.vehicle.yaw.toFixed(3) } : {}), rt: +this.rtt.toFixed(3) });
    }
    this.pingT -= dt;
    if (this.pingT <= 0) {
      this.pingT = 1;
      this.link.send({ t: 'ping', c: now() });
      this.link.routeType().then(rt => { this.route = rt; });
      const el = document.querySelector('#netinfo');
      if (el) el.textContent = `ping ${Math.round(this.rtt * 1000)} ms · ${({ host: 'same network', srflx: 'direct', prflx: 'direct' })[this.route] || 'connecting'}`;
    }
  }

  // local shot: immediate visuals, then the host resolves damage authoritatively
  fire(res) {
    const me = this.me;
    const eye = [me.x, me.y + (me.crouch ? CROUCH_EYE : EYE_H), me.z];
    const def = WEAPONS[res.weapon];
    const ends = [];
    for (const d of res.pellets) {
      const wr = this.world.raycast(eye[0], eye[1], eye[2], d[0], d[1], d[2], def.range);
      let best = wr.t, kind = wr.hit ? 1 : 0;
      for (const q of this.players.values()) {
        if (q === me || !q.alive) continue;
        const h = q.crouch ? CROUCH_H : PLAYER_H, r = PLAYER_R + 0.05;
        const tt = rayAABB(eye[0], eye[1], eye[2], d[0], d[1], d[2], q.x - r, q.y, q.z - r, q.x + r, q.y + h, q.z + r);
        if (tt >= 0 && tt < best) { best = tt; kind = q.team === me.team ? 0 : 2; }
      }
      ends.push([eye[0] + d[0] * best, eye[1] + d[1] * best, eye[2] + d[2] * best, kind]);
    }
    this.link.send({ t: 'f', o: eye.map(v => +v.toFixed(3)), d: res.pellets.map(v => v.map(x => +x.toFixed(4))), w: res.weapon });
    this.app.handleEvents([{ type: 'shot', s: me.id, w: res.weapon, o: eye, e: ends }], this, this);
  }

  quit() { this.online.leave(); }
}
