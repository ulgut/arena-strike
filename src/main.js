// App entry: menus, sessions (solo / online), main loop, event → effects/HUD/audio.
import { itemName, ITEM_INFO } from './client/hotbar.js';
import { Renderer } from './client/render.js';
import { Input, P1Controller, HELP, HELP_TOUCH, latch, insertionPref } from './client/input.js';
import { INSERTIONS } from './sim/vehicles.js';
import { Victory } from './client/victory.js';
import { TouchControls, hasTouch, setupOrientation, goFullscreenLandscape } from './client/touch.js';
import { Hud, scoreboardHTML } from './client/hud.js';
import { initAudio, sfx, setVolume } from './client/audio.js';
import { recordMatch, boardRows, clearBoard } from './client/leaderboard.js';
import { Game } from './sim/game.js';
import { MAPS, MAP_BY_ID, MAP_SIZES, getMap, randomSeed } from './sim/maps.js';
import { TEAMS, EMOTES } from './sim/constants.js';
import { Online } from './net/online.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const cfg = Object.assign({ mode: 'solo', mapId: 'foundry', teams: 2, teamSize: 5, diff: 'hard', target: 50, time: 10, mapSize: 'large', ffa: false, ffaSize: 8, p1team: 0, p2team: 1, soloteam: 0 },
  JSON.parse(localStorage.getItem('fpsg1.cfg') || '{}'));
if (cfg.mode === 'split') cfg.mode = 'solo';
const saveCfg = () => localStorage.setItem('fpsg1.cfg', JSON.stringify(cfg));

let renderer, input, hud, online;
let session = null;
let lastT = performance.now();
let victory = null;
let sirenT = 0;
// ?renderEvery=N renders 1 of N frames (CI runs on a CPU rasterizer; the simulation still runs every frame)
const RENDER_EVERY = Math.max(1, +new URLSearchParams(location.search).get('renderEvery') || 1);
let frameNo = 0;

// ----------------------------------------------------------------------------- app
export const app = {
  get renderer() { return renderer; }, get input() { return input; }, get hud() { return hud; },
  cfg, startSession, endSession, showScreen, handleEvents, showEnd, names,
  showPauseOverlay: () => showPauseOverlay(),
};

async function boot() {
  try {
    renderer = await Renderer.create($('#game'));
  } catch (e) {
    console.error(e);
    $('#gpu-info').textContent = 'Graphics init failed: ' + e.message + ' — try ?gpu=webgl';
    return;
  }
  input = new Input(renderer.canvas);
  input.touch = new TouchControls($('#touch'));
  setupOrientation($('#rotate'));
  if (hasTouch()) { document.body.classList.add('is-touch'); $('#ctp-resume').textContent = 'Tap to play'; }
  hud = new Hud($('#hud'));
  online = new Online(app);
  $('#gpu-info').textContent = `Graphics backend: ${renderer.backend}`;
  setupMenu();
  showcase(cfg.mapId);
  input.onLockChange = locked => {
    if (!session) return;
    if (locked || session.state.over || hasTouch()) return;
    if (session.pausable) pause(true); else showPauseOverlay();
  };
  addEventListener('keydown', e => {
    if (e.code === 'Escape' && session && !session.pausable && !document.pointerLockElement) showPauseOverlay();
  });
  requestAnimationFrame(loop);
}

function names() {
  return { p1: ($('#name1').value.trim() || 'Player 1').slice(0, 16) };
}

// ----------------------------------------------------------------------------- loop
// Background tabs pause requestAnimationFrame. A host (or online client) must keep simulating/networking
// when its tab is hidden, so a Web Worker timer (not throttled like main-thread timers) drives
// frames without rendering while hidden.
let bgWorker = null, bgLast = 0;
function startBackgroundTicker() {
  if (bgWorker) return;
  const src = 'let iv=null;onmessage=e=>{clearInterval(iv);if(e.data>0)iv=setInterval(()=>postMessage(0),e.data)}';
  bgWorker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  bgWorker.onmessage = () => {
    if (!document.hidden || !session || session.pausable) return;
    const t = performance.now();
    const dt = Math.min(0.1, (t - bgLast) / 1000);
    bgLast = t;
    try { session.frame(dt); } catch (e) { console.error(e); }
  };
}
document.addEventListener('visibilitychange', () => {
  startBackgroundTicker();
  bgLast = performance.now();
  bgWorker.postMessage(document.hidden ? 1000 / 30 : 0);
  if (!document.hidden) lastT = performance.now();
});

function loop(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  if (victory) victory.update(dt);
  if (session) {
    // vehicle guns aim at whatever is under the crosshair (third-person camera)
    for (const id of session.localIds || []) {
      const p = session.state.players.get(id);
      if (p) p.aimPoint = p.ride && p.ride.phase === 'drive' ? renderer.crosshairTarget(session.state.world, 0) : null;
    }
    session.frame(dt);
    const st = session.state;
    renderer.update(st, dt);
    hud.update(st, dt);
    hud.updateGlobal(st);
    if (input.touch.active) {
      const me = st.players.get(session.localIds[0]);
      input.touch.setVehicle(me && me.ride && me.ride.phase === 'drive' ? me.ride.kind : null);
      const held = me && me.alive && me._hb && me._hb.held ? ITEM_INFO[me._hb.held] : null;
      input.touch.setInteract(held && held.icon, held && (me._hb.held === 'med' && Math.ceil(me.hp) >= me.maxHp ? 'FULL HP' : held.cta));
      // let taps reach the death-screen insertion picker / the comms wheel underneath
      input.touch.root.style.pointerEvents = (me && !me.alive) || input.touch.wheel ? 'none' : '';
    }
    const ctrls = session.locals ? session.locals.map(l => l.ctrl) : [session.ctrl];
    ctrls.forEach((c, i) => hud.drawWheel(i, c && c.wheel));
    // nuke siren once a second during the countdown
    if (st.nuke && !st.nuke.done && st.nuke.at > st.time) { sirenT -= dt; if (sirenT <= 0) { sirenT = 1; sfx('siren'); } }
    // local drop-in feedback: wind during freefall, chute pop
    for (const id of session.localIds) {
      const p = st.players.get(id); if (!p) continue;
      if (p.drop === 'heli' && !p._heli) { p._heli = true; sfx('chopper'); }
      if (p.drop === 'free' && !p._wind) { p._wind = true; sfx('wind'); }
      if (!p.drop) { p._wind = p._heli = false; }
    }
    const tab = input.k('Tab') && !st.over;
    if (tab !== hud._tab) { hud._tab = tab; hud.showScoreboard(st, tab); }
    else if (tab && ((hud._sbT = (hud._sbT || 0) + dt) > 0.5)) { hud._sbT = 0; hud.showScoreboard(st, true); }
  } else if (showcaseState) {
    const s = showcaseState, p = s.players.get('__cam');
    s.time += dt;
    p.yaw += dt * 0.06;
    renderer.update(s, dt);
  }
  renderer.adapt(dt);   // before drawing: a resolution change resizes (wipes) the canvas, which this frame then redraws
  if (++frameNo % RENDER_EVERY === 0) renderer.render();
  requestAnimationFrame(loop);
}

// Slow camera orbit around the selected map behind the menu.
let showcaseState = null;
function showcase(mapId) {
  const map = getMap(mapId, 1, cfg.mapSize);
  renderer.setViews(['__cam']);
  renderer.loadMap(map);
  renderer.setPickups([]);
  showcaseState = {
    time: 0, pickups: [], teamScores: [0, 0], killTarget: 25,
    players: new Map([['__cam', { id: '__cam', name: '', team: 0, x: 0, y: 16, z: 0, yaw: 0.6, pitch: -0.32, alive: true, hp: 100, maxHp: 100, shield: 0, power: {}, protectUntil: 0, weapons: [{ id: 'rifle', mag: 30, reloadUntil: 0 }], cur: 0, vx: 0, vz: 0, zoom: false }]]),
  };
  renderer.views[0].vmRoot.visible = false;
  renderer.views[0].gunId = 'none';
}

// ----------------------------------------------------------------------------- sessions
function startSession(s) {
  session = s;
  showcaseState = null;
  $('#menu').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  input.enabled = true;
  hud.feed = [];
  $('#killfeed').innerHTML = '';
  initAudio();
  input.touch.setActive(hasTouch());
  if (s.pausable) pause(true, true);
  else { showPauseOverlay(); $('#ctp-title').textContent = 'Match started!'; $('#ctp-resume').textContent = hasTouch() ? 'Tap to play' : 'Click to play'; $('#ctp-help').innerHTML = hasTouch() ? HELP_TOUCH : (s.helpText || ''); }
}

function endSession(toScreen = 'main') {
  if (session && session.dispose) session.dispose();
  session = null;
  input.enabled = false;
  input.unlock();
  input.touch.setActive(false);
  $('#hud').classList.add('hidden');
  $('#clicktoplay').classList.add('hidden');
  $('#netinfo').textContent = '';
  hud.showScoreboard(null, false);
  if (victory) { victory.finish(); victory = null; }
  showcase(cfg.mapId);
  showScreen(toScreen);
}

function renderInsertPicker() {
  const el = $('#ctp-insert');
  if (!el || !session) return;
  const cur = insertionPref();
  el.innerHTML = '<div class="fine">Insertion (keys 1–4 while dead):</div>' + INSERTIONS.map((it, i) => `<button data-ins="${it.id}" class="${it.id === cur ? 'on' : ''}" title="${it.desc}">${it.icon} ${it.label}<small>${i + 1}</small></button>`).join('');
  el.onclick = e => {
    const b = e.target.closest('[data-ins]'); if (!b) return;
    localStorage.setItem('fpsg1.ins', b.dataset.ins);
    if (session.setInsertion) session.setInsertion(b.dataset.ins);
    else if (session.game) for (const id of session.localIds) session.game.setInsertion(id, b.dataset.ins);
    renderInsertPicker();
  };
}

function pause(on, first = false) {
  renderInsertPicker();
  if (!session) return;
  session.paused = on;
  $('#clicktoplay').classList.toggle('hidden', !on);
  $('#ctp-title').textContent = first ? 'Ready?' : 'Paused';
  $('#ctp-help').innerHTML = hasTouch() ? HELP_TOUCH : (session.helpText || '');
  $('#ctp-invite-box').classList.add('hidden');
  $('#ctp-resume').textContent = first ? (hasTouch() ? 'Tap to play' : 'Click to play') : 'Resume';
}

function showPauseOverlay() {
  $('#clicktoplay').classList.remove('hidden');
  renderInsertPicker();
  $('#ctp-invite-box').classList.toggle('hidden', !(session && session.isHost));
  $('#ctp-title').textContent = 'Menu';
  $('#ctp-help').innerHTML = 'The match keeps running while you are here (online).';
  $('#ctp-resume').textContent = 'Back to game';
}

class LocalSession {
  constructor(c) {
    this.pausable = true;
    const g = this.game = new Game({ mapId: c.mapId, seed: c.seed || randomSeed(), mapSize: c.mapSize, teams: c.ffa ? c.ffaSize : c.teams, ffa: !!c.ffa, killTarget: c.target ?? 50, timeLimit: (c.time ?? 10) * 60, botLevel: c.diff });
    const nm = names();
    const humans = [{ name: nm.p1, team: c.ffa ? 0 : Math.min(c.soloteam, c.teams - 1), ctrl: new P1Controller(input, 0), label: '' }];
    this.locals = humans.map(h => ({ pid: g.addPlayer({ name: h.name, team: h.team, aimAssist: !!h.assist }).id, ctrl: h.ctrl }));
    for (const l of this.locals) g.setInsertion(l.pid, insertionPref());
    g.fillBots(c.teamSize);
    this.localIds = this.locals.map(l => l.pid);
    renderer.setViews(this.localIds);
    renderer.loadMap(g.map);
    renderer.setPickups(g.pickups);
    hud.setViews(this.localIds, humans.map(h => h.label));
    hud.setMap(g.map);
    this.helpText = HELP;
    this.paused = true;
  }
  get state() { return this.game; }
  frame(dt) {
    if (this.paused) return;
    const g = this.game;
    for (const l of this.locals) {
      const p = g.players.get(l.pid);
      const inp = latch(p.input, l.ctrl.poll(p, dt));
      if (inp.ins) g.setInsertion(l.pid, inp.ins);
      p.input = p.alive && !this.inputLocked ? inp : {};
      if (inp.jump && p.onGround && p.alive) sfxLocal('jump');
    }
    g.update(dt);
    handleEvents(g.drainEvents(), g, this);
  }
  isLocal(id) { return this.localIds.includes(id); }
}

// ----------------------------------------------------------------------------- events → feedback
function sfxLocal(name) { sfx(name); }

function audioPos(st, x, z, sess) {
  // distance & pan relative to the nearest local player
  let best = null, bd = 1e9;
  for (const id of sess.localIds) {
    const p = st.players.get(id); if (!p) continue;
    const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; }
  }
  if (!best) return { dist: 0, pan: 0 };
  const ang = Math.atan2(-(x - best.x), -(z - best.z)) - best.yaw;
  return { dist: bd, pan: -Math.sin(ang) * 0.8 };
}

function handleEvents(evs, st, sess) {
  for (const ev of evs) {
    switch (ev.type) {
      case 'shot': {
        renderer.onShot(ev, st);
        const local = sess.isLocal(ev.s);
        sfx('shot', local ? { w: ev.w, dist: 0, pan: 0 } : { w: ev.w, ...audioPos(st, ev.o[0], ev.o[2], sess) });
        break;
      }
      case 'hit': {
        if (sess.isLocal(ev.a)) { hud.hitmarker(ev.a, ev.h); sfx(ev.h ? 'head' : 'hit'); }
        if (sess.isLocal(ev.t)) { const p = st.players.get(ev.t); if (p) hud.hurt(ev.t, ev.ax, ev.az, p); sfx('hurt'); }
        break;
      }
      case 'kill': {
        hud.addKill(st, ev);
        const v = st.players.get(ev.v);
        if (sess.isLocal(ev.k) && ev.k !== ev.v && v) { hud.message(ev.k, `<span style="color:#ff6a3d">ELIMINATED</span> ${esc(v.name)}${ev.h ? '<small>HEADSHOT</small>' : ''}`, 1.6); sfx('kill'); }
        if (sess.isLocal(ev.v)) sfx('death');
        break;
      }
      case 'power':
        if (sess.isLocal(ev.id)) { hud.message(ev.id, `<span style="color:#ffd27a">${ev.streak} KILL STREAK</span><small>${ev.stored ? ev.label.replace(/ (ONLINE|DEPLOYED|INBOUND|INCOMING)$/, '') + (hasTouch() ? ' added to your bar · tap it, then FIRE' : ' added to your hotbar · select it and click to use') : ev.label}</small>`, 3.5); sfx('power'); }
        break;
      case 'used':
        if (sess.isLocal(ev.id) && ev.kind !== 'airstrike' && ev.kind !== 'nuke') { hud.message(ev.id, `<span style="color:#ffd27a">${ev.kind === 'uav' ? '🛰 RECON DRONE ONLINE' : '🤖 ATTACK DRONE DEPLOYED'}</span>`, 2.5); sfx('power'); }
        break;
      case 'dropped': renderer.addPickup(st.pickups[ev.pk.i] || ev.pk); if (sess.isLocal(ev.id)) sfx('click'); break;
      case 'pickup':
        if (sess.isLocal(ev.id) && ev.kind === 'drop') { sfx('pickup'); hud.message(ev.id, `<small>PICKED UP ${itemName(ev.item).toUpperCase()}</small>`, 1.2); break; }
        if (sess.isLocal(ev.id)) { sfx(ev.kind === 'power' ? 'power' : 'pickup'); hud.message(ev.id, ev.kind === 'health' ? '<small>+HEALTH / +MEDKIT</small>' : ev.kind === 'power' ? `<span style="color:${{ damage: '#ff5a5a', speed: '#5ad8ff', health: '#5aff8a' }[ev.p]}">${{ damage: 'DAMAGE x1.5', speed: 'SPEED BOOST', health: 'HEALTH SURGE' }[ev.p]}</span>` : `<small>PICKED UP ${ev.w.toUpperCase()}</small>`, 1.6); }
        break;
      case 'boom': {
        const d = renderer.explosion(ev, st);
        sfx('boom', { w: ev.w, ...renderer.audioAt(ev.x, ev.z, st) });
        void d;
        break;
      }
      case 'ram': { renderer.dust(ev.x, ev.y, ev.z); renderer.shake = Math.max(renderer.shake, sess.isLocal(ev.id) ? 1.2 : 0.3); sfx('boom', { w: 'ram', ...renderer.audioAt(ev.x, ev.z, st) }); if (sess.isLocal(ev.id)) hud.message(ev.id, '<span style="color:#ff6a3d">ROADKILL!</span><small>bailing out</small>', 2); break; }
      case 'medkit': if (sess.isLocal(ev.id)) { sfx('pickup'); hud.message(ev.id, '<small>➕ MEDKIT — healing</small>', 1.2); } break;
      case 'throw': { const p = st.players.get(ev.id); if (p) sfx('throw', renderer.audioAt(p.x, p.z, st)); break; }
      case 'camera': if (sess.isLocal(ev.id)) { sfx('beep'); hud.message(ev.id, '<small>📷 CAMERA PLACED — spotted enemies show on your team\'s minimap</small>', 2); } break;
      case 'jet': for (const id of sess.localIds) { const me = st.players.get(id); if (me && me.team === ev.team) { hud.message(id, '<span style="color:#ffd27a">✈ AIRSTRIKE INBOUND</span><small>jet run on the marked enemy position</small>', 3); hud.pings.push({ x: ev.x, z: ev.z, team: ev.team, icon: '✈', until: performance.now() + 9000 }); } } break;
      case 'nuke': for (const id of sess.localIds) hud.message(id, `<span style="color:${TEAMS[ev.team].css}">☢ ${TEAMS[ev.team].name.toUpperCase()} LAUNCHED A NUKE</span><small>10 seconds…</small>`, 3); break;
      case 'nukeboom': {
        renderer.nukeFlash(); sfx('nuke');
        const f = $('#nukeflash'); f.style.transition = 'none'; f.style.opacity = 1;
        requestAnimationFrame(() => { f.style.transition = 'opacity 3s ease-out'; f.style.opacity = 0; });
        break;
      }
      case 'dual': { const p = st.players.get(ev.id); if (p) for (const id of sess.localIds) hud.message(id, `<span style="color:#ffd23d">${sess.isLocal(ev.id) ? 'YOU ARE' : esc(p.name) + ' IS'} DUAL WIELDING</span><small>top fragger · 5 kills from the end</small>`, 3); sfx('dual'); break; }
      case 'cmd': { const me = sess.localIds.map(id => st.players.get(id)).find(Boolean); if (me && me.team === ev.team) { hud.addComms(st, ev); sfx('comms'); } break; }
      case 'emote': renderer.emote(ev.id, ev.e); if (sess.isLocal(ev.id)) hud.message(ev.id, `<span style="font-size:42px">${(EMOTES.find(x => x.id === ev.e) || {}).icon || ''}</span>`, 1.5); break;
      case 'land': renderer.dust(ev.x, ev.y, ev.z); if (sess.isLocal(ev.id)) sfx('land'); break;
      case 'chute': { const p = st.players.get(ev.id); if (p) sfx('chute', sess.isLocal(ev.id) ? {} : renderer.audioAt(p.x, p.z, st)); break; }
      case 'over': {
        // winners get the extraction cinematic, everyone else goes straight to the leaderboard
        const meP = sess.localIds.map(id => st.players.get(id)).find(Boolean);
        if (meP && meP.team === ev.winner && st.world) {
          setTimeout(() => {
            if (session !== sess) return;
            sess.inputLocked = true;
            input.unlock();
            $('#hud').classList.add('vic');
            victory = new Victory({ renderer, state: st, myId: meP.id, myTeam: meP.team, sfx,
              setBanner: h => { $('#vicbanner').innerHTML = h; },
              onDone: () => { victory = null; $('#hud').classList.remove('vic'); showEnd(st, sess); } });
          }, 1200);
        } else setTimeout(() => showEnd(st, sess), 2200);
      }
        for (const id of sess.localIds) { const pp = st.players.get(id); if (!pp || pp.team !== ev.winner) hud.message(id, `<span style="color:${TEAMS[ev.winner].css}">${TEAMS[ev.winner].name.toUpperCase()} WINS</span>`, 3); }
        {
          const mine = sess.localIds.map(id => st.players.get(id)).filter(Boolean);
          sfx(mine.some(p => p.team === ev.winner) ? 'win' : 'lose');
        }
        break;
    }
  }
}

function showEnd(st, sess) {
  if (session !== sess) return;
  input.unlock();
  const standings = [...st.players.values()].map(p => ({ name: p.name, team: p.team, isBot: p.isBot, kills: p.kills, deaths: p.deaths, best: p.bestStreak ?? p.best ?? 0, heads: p.heads || 0, dmg: p.dmg || 0 }));
  if (!sess.recorded) { sess.recorded = true; recordMatch({ standings, winner: st.winner, mapName: st.map ? st.map.name : '', teamCount: st.teamScores.length, scores: st.teamScores }); }
  const champ = st.ffa ? [...st.players.values()].find(p => p.team === st.winner) : null;
  $('#end-title').innerHTML = st.ffa
    ? `<span style="color:${TEAMS[st.winner].css}">${esc(champ ? champ.name : 'Someone')} wins!</span> <small style="color:#9aa5b5">${st.teamScores[st.winner]} kills</small>`
    : `<span style="color:${TEAMS[st.winner].css}">${TEAMS[st.winner].name} team wins!</span> <small style="color:#9aa5b5">${st.teamScores.join(' – ')}</small>`;
  const mine = sess.localIds.map(id => st.players.get(id)).find(Boolean);
  $('#end-board').innerHTML = scoreboardHTML(st, '', mine ? mine.team : -1);
  $('#end-again').classList.toggle('hidden', !!sess.isClient);
  $('#end-again').textContent = sess.isHost ? 'Back to lobby' : 'Play again';
  $('#menu').classList.remove('hidden');
  $('#clicktoplay').classList.add('hidden');
  showScreen('end');
}

// ----------------------------------------------------------------------------- menu
function showScreen(name) {
  $('#menu').classList.remove('hidden');
  $$('#menu > section').forEach(s => s.classList.toggle('hidden', s.id !== 'scr-' + name));
  if (name === 'leaderboard') renderBoard();
}

function seg(id, values, get, set, render) {
  const el = $(id);
  if (values) el.innerHTML = values.map(v => `<button data-v="${v[0]}" ${v[2] ? `style="--c:${v[2]}"` : ''}>${v[1]}</button>`).join('');
  const sync = () => el.querySelectorAll('button').forEach(b => b.classList.toggle('on', String(get()) === b.dataset.v));
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; set(b.dataset.v); saveCfg(); sync(); render && render(); sfx('click'); };
  sync();
  return sync;
}

function setupMenu() {
  $('#name1').value = localStorage.getItem('fpsg1.name1') || '';
  $('#name1').oninput = () => localStorage.setItem('fpsg1.name1', $('#name1').value);
  document.body.addEventListener('click', e => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    initAudio(); sfx('click');
    if (b.dataset.mode) { cfg.mode = b.dataset.mode; saveCfg(); }
    if (b.dataset.go === 'setup') openSetup(cfg.mode);
    else showScreen(b.dataset.go);
  });
  // map cards
  $('#map-cards').innerHTML = MAPS.map(m => `<button class="card" data-map="${m.id}"><b>${m.name}</b><small>${m.desc}</small></button>`).join('');
  const syncMaps = () => $$('#map-cards .card').forEach(c => c.classList.toggle('on', c.dataset.map === cfg.mapId));
  $('#map-cards').onclick = e => { const c = e.target.closest('.card'); if (!c) return; cfg.mapId = c.dataset.map; saveCfg(); syncMaps(); showcase(cfg.mapId); sfx('click'); };
  syncMaps();
  const teamVals = () => TEAMS.slice(0, cfg.teams).map((t, i) => [i, t.name, t.css]);
  const renderTeamSegs = () => {
    seg('#seg-soloteam', teamVals(), () => cfg.soloteam, v => cfg.soloteam = +v);
  };
  seg('#seg-teams', null, () => cfg.teams, v => { cfg.teams = +v; for (const k of ['p1team', 'p2team', 'soloteam']) cfg[k] = Math.min(cfg[k], cfg.teams - 1); }, renderTeamSegs);
  seg('#seg-size', [1, 2, 3, 4, 5, 6, 8].map(n => [n, n]), () => cfg.teamSize, v => cfg.teamSize = +v);
  seg('#seg-diff', null, () => cfg.diff, v => cfg.diff = v);
  seg('#seg-mapsize', null, () => cfg.mapSize, v => { cfg.mapSize = v; showcase(cfg.mapId); });
  seg('#seg-target', null, () => cfg.target, v => { cfg.target = +v; if (!cfg.target && !cfg.time) cfg.time = 10; });
  seg('#seg-time', null, () => cfg.time, v => { cfg.time = +v; if (!cfg.target && !cfg.time) cfg.target = 50; });
  seg('#seg-ffasize', [4, 6, 8, 12, 16].map(n => [n, n]), () => cfg.ffaSize, v => cfg.ffaSize = +v);
  const syncMode = () => { for (const el of $$('.tdm-only')) el.classList.toggle('hidden', cfg.ffa); for (const el of $$('.ffa-only')) el.classList.toggle('hidden', !cfg.ffa); };
  seg('#seg-mode', null, () => cfg.ffa ? 'ffa' : 'tdm', v => { cfg.ffa = v === 'ffa'; }, syncMode);
  syncMode();
  renderTeamSegs();
  $('#setup-back').onclick = () => { if (cfg.mode === 'host' && online.role === 'host') { online.broadcastLobby(); showScreen('lobby'); } else showScreen('main'); };
  $('#btn-start').onclick = () => {
    initAudio();
    if (cfg.mode === 'host' && online.role === 'host') online.startHostedMatch();
    else startSession(new LocalSession(cfg));
  };
  $('#ctp-resume').onclick = () => {
    if (!session) return;
    initAudio();
    if (hasTouch()) goFullscreenLandscape(); else input.lock();
    if (session.pausable) pause(false);
    $('#clicktoplay').classList.add('hidden');
  };
  $('#ctp-quit').onclick = () => { if (session && session.quit) session.quit(); else endSession('main'); };
  $('#end-menu').onclick = () => { if (session && session.quit) session.quit(); else endSession('main'); };
  $('#end-again').onclick = () => {
    if (session && session.isHost) { session.backToLobby(); return; }
    const c = { ...cfg };
    endSession('main');
    startSession(new LocalSession(c));
  };
  $('#lb-clear').onclick = () => { if (confirm('Clear the leaderboard on this computer?')) { clearBoard(); renderBoard(); } };
  // settings
  $('#sens').value = input.sens;
  $('#sens').oninput = e => { input.sens = +e.target.value; localStorage.setItem('fpsg1.sens', input.sens); };
  $('#vol').value = localStorage.getItem('fpsg1.vol') ?? 0.5;
  $('#vol').oninput = e => setVolume(+e.target.value);
  seg('#seg-quality', null, () => renderer.quality, v => { localStorage.setItem('fpsg1.quality', v); renderer.applyQuality(v); if (!session) showcase(cfg.mapId); });
  seg('#seg-aim', null, () => localStorage.getItem('fpsg1.aim') || 'hold', v => localStorage.setItem('fpsg1.aim', v));
  seg('#seg-gpu', null, () => window.__GPU, v => { localStorage.setItem('fpsg1.gpu', v); location.search = ''; });
}

function openSetup(mode) {
  cfg.mode = mode; saveCfg();
  $('#setup-title').textContent = mode === 'host' ? 'Online match settings' : 'Play vs bots';
  $('#solo-opts').classList.toggle('hidden', mode !== 'solo');
  $('#btn-start').textContent = mode === 'host' ? 'Start online match' : 'Start match';
  showScreen('setup');
}
app.openSetup = openSetup;

function renderBoard() {
  const rows = boardRows();
  $('#lb-table').innerHTML = rows.length ? `<table class="lb"><tr><th>#</th><th>Player</th><th>Wins</th><th>Games</th><th>Kills</th><th>Deaths</th><th>K/D</th><th>Best streak</th></tr>
    ${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${r.wins}</td><td>${r.games}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.kd.toFixed(2)}</td><td>${r.best}</td></tr>`).join('')}</table>`
    : '<p class="fine">No matches recorded yet. Finish a match to get on the board!</p>';
}

window.__fps = { // debug/testing hooks (used by the e2e + performance tests)
  get session() { return session; },
  get renderer() { return renderer; },
  // Run N full frames (sim + scene update + HUD + render) back-to-back and wait for the GPU.
  async bench(frames = 120) {
    const st = () => session.state;
    const sync = async () => {
      const r = renderer.r;
      if (r.backend && r.backend.device) await r.backend.device.queue.onSubmittedWorkDone();
      else { const gl = r.getContext(); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    };
    if (session.pausable) session.paused = false;
    for (let i = 0; i < 10; i++) { session.frame(1 / 60); renderer.update(st(), 1 / 60); hud.update(st(), 1 / 60); renderer.render(); }
    await sync();
    const t0 = performance.now();
    let simMs = 0;
    for (let i = 0; i < frames; i++) {
      const a = performance.now(); session.frame(1 / 60); simMs += performance.now() - a;
      renderer.update(st(), 1 / 60); hud.update(st(), 1 / 60); renderer.render();
    }
    await sync();
    const ms = (performance.now() - t0) / frames;
    return { msPerFrame: +ms.toFixed(2), fps: Math.round(1000 / ms), simMs: +(simMs / frames).toFixed(2), pixelRatio: renderer.r.getPixelRatio(), backend: renderer.backend, players: st().players.size };
  },
};
boot();
