import { randomSeed } from '../sim/maps.js';
// Host session: runs the authoritative Game in this browser, relays state to every connected player.
import { Game } from '../sim/game.js';
import { DROP_CODE } from '../sim/drop.js';
import { P1Controller, HELP, latch, insertionPref } from '../client/input.js';

const SNAP_HZ = 20;
const r2 = v => Math.round(v * 100) / 100;

export function packPlayer(p, now) {
  const flags = (p.zoom ? 1 : 0) | (p.onGround ? 2 : 0) | (p.crouch ? 4 : 0) | (p.protectUntil > now ? 8 : 0) |
    (p.power.speed > now ? 16 : 0) | (p.power.damage > now ? 32 : 0) | (p.power.rapid > now ? 64 : 0) | (p.dual ? 128 : 0) | (p.ride ? 1024 : 0) | ((DROP_CODE[p.drop] || 0) << 11) | (p.sprint ? 16384 : 0);
  return [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), Math.ceil(p.hp), Math.ceil(p.shield), p.alive ? 1 : 0,
    p.weapons[p.cur].id, flags, p.kills, p.deaths, p.streak, p.bestStreak, r2(p.vx), r2(p.vz), p.maxHp];
}

export class HostSession {
  constructor(app, online, cfg, lobby) {
    this.app = app; this.online = online; this.cfg = cfg;
    this.isHost = true; this.pausable = false;
    const g = this.game = new Game({ mapId: cfg.mapId, seed: cfg.seed || randomSeed(), mapSize: cfg.mapSize, teams: cfg.ffa ? Math.max(cfg.ffaSize || 8, lobby.size) : cfg.teams, ffa: !!cfg.ffa, killTarget: cfg.target ?? 50, timeLimit: (cfg.time ?? 10) * 60, botLevel: cfg.diff });
    let ffaTeam = 0;
    this.links = new Map();          // playerId -> link
    for (const m of lobby.values()) {
      const team = cfg.ffa ? ffaTeam++ : Math.min(m.team, cfg.teams - 1);
      if (m.id === 'h') g.addPlayer({ id: 'h', name: m.name, team });
      else { g.addPlayer({ id: m.id, name: m.name, team, ctrl: 'remote' }); this.links.set(m.id, m.link); }
    }
    g.fillBots(cfg.teamSize);
    g.setInsertion('h', insertionPref());
    this.localIds = ['h'];
    this.ctrl = new P1Controller(app.input, 0);
    this.snapT = 0;
    this.helpText = HELP;
    const { renderer, hud } = app;
    renderer.setViews(this.localIds); renderer.loadMap(g.map); renderer.setPickups(g.pickups);
    hud.setViews(this.localIds, ['HOST']); hud.setMap(g.map);
    for (const [id, link] of this.links) link.send(this.startMsg(id));
    g.drainEvents(); // join events already reflected in roster
  }
  get state() { return this.game; }
  isLocal(id) { return id === 'h'; }

  roster() { return [...this.game.players.values()].map(p => ({ id: p.id, name: p.name, team: p.team, isBot: p.isBot })); }

  startMsg(you) {
    const g = this.game;
    return { t: 'start', you, mapId: g.mapId, seed: g.seed, size: g.mapSize, teams: g.teamCount, target: g.killTarget, diff: g.botLevel, roster: this.roster(), ffa: g.ffa, timeLimit: g.timeLimit,
      scores: g.teamScores, pk: g.pickups.map(p => p.active ? 1 : 0), time: g.time, over: g.over, winner: g.winner };
  }

  // late join while the match is running
  addRemote(id, name, team, link) {
    const g = this.game;
    // free-for-all: take over a bot's colour; teams: keep teams balanced by dropping a bot from that team
    const t = g.ffa ? ([...g.players.values()].find(p => p.isBot) || { team: 0 }).team : Math.min(team, g.teamCount - 1);
    if (g.ffa) { const bot = [...g.players.values()].find(p => p.isBot && p.team === t); if (bot) g.removePlayer(bot.id); }
    g.addPlayer({ id, name, team: t, ctrl: 'remote' });
    const onTeam = [...g.players.values()].filter(p => p.team === t);
    if (onTeam.length > this.cfg.teamSize) { const bot = onTeam.find(p => p.isBot); if (bot) g.removePlayer(bot.id); }
    this.links.set(id, link);
    link.send(this.startMsg(id));
  }

  removeRemote(id) {
    const g = this.game;
    const p = g.players.get(id);
    this.links.delete(id);
    if (!p) return;
    g.removePlayer(id);
    g.addBot(p.team); // replace with a bot so teams stay even
  }

  onMessage(id, m) {
    const g = this.game;
    switch (m.t) {
      case 'st': g.applyRemoteState(id, m); { const p = g.players.get(id); if (p && m.rt) p.rtt = Math.min(0.5, m.rt); } break;
      case 'f': g.remoteFire(id, m); break;
      case 'g': g.remoteGadget(id, m); break;
      case 'drop': g.remoteDrop(id, m); break;
      case 'cmd': g.command(g.players.get(id), String(m.c), Array.isArray(m.d) ? m.d : null); break;
      case 'emote': g.emote(g.players.get(id), String(m.e)); break;
      case 'ins': g.setInsertion(id, String(m.k)); break;
      case 'vf': g.remoteVehicleFire(id, m); break;
      case 'bail': g.remoteBail(id); break;
    }
  }

  frame(dt) {
    const g = this.game;
    const me = g.players.get('h');
    if (me) { const inp = latch(me.input, this.ctrl.poll(me, dt)); if (inp.ins) g.setInsertion('h', inp.ins); me.input = me.alive && !this.inputLocked ? inp : {}; }
    g.update(dt);
    const evs = g.drainEvents();
    this.app.handleEvents(evs, g, this);
    // relay events reliably (roster changes included so clients can create/remove players)
    const out = evs.map(e => e.type === 'join' ? { ...e } : e);
    if (out.length) for (const link of this.links.values()) link.send({ t: 'ev', e: out });
    this.snapT -= dt;
    if (this.snapT <= 0) {
      this.snapT = 1 / SNAP_HZ;
      const now = g.time;
      const p = [...g.players.values()].map(q => packPlayer(q, now));
      const base = { t: 'snap', tm: +now.toFixed(3), p, sc: g.teamScores, en: g.ents, nk: g.nuke && !g.nuke.done ? [g.nuke.team, +g.nuke.at.toFixed(2)] : 0 };
      for (const [id, link] of this.links) {
        const q = g.players.get(id);
        const meInfo = q ? { pw: [q.power.speed, q.power.damage, q.power.rapid].map(v => +v.toFixed(2)), ra: +q.respawnAt.toFixed(2), kb: q.killedBy || null, pu: +q.protectUntil.toFixed(2), sq: q.sq,
          gd: [q.gren || 0, +(q.grenRegen || 0).toFixed(1), +(q.camCd || 0).toFixed(1), +(q.xrayUntil || 0).toFixed(2), +(q.xrayCd || 0).toFixed(1), q.medkits || 0, +(q.healUntil || 0).toFixed(2)], rv: [...g.revealed[q.team]], du: q.dual ? 1 : 0, iv: [q.inv.uav, q.inv.drone, q.inv.airstrike, q.inv.nuke], gm: q.grenMax || 0 } : null;
        link.sendU({ ...base, me: meInfo });
      }
    }
  }

  backToLobby() {
    for (const link of this.links.values()) link.send({ t: 'lobbyback' });
    this.online.returnToLobby();
  }
  quit() { this.online.leave(); }
}
