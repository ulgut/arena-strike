// Keyboard / mouse / gamepad input. Produces per-player input objects and applies look rotation.
import { WEAPONS } from '../sim/weapons.js';
import { COMMANDS, EMOTES } from '../sim/constants.js';
import { INSERTIONS } from '../sim/vehicles.js';
import { hotbarItems, arrange, keyOf, orderOf, invLayout, HOTBAR, INV_COLS, INV_CELL } from './hotbar.js';

export function insertionPref() { const v = localStorage.getItem('fpsg1.ins'); return INSERTIONS.some(i => i.id === v) ? v : 'heli'; }

export const HELP_TOUCH = 'Left side: move (push the stick to the edge to sprint) · right side: drag to look · FIRE (drag on it to aim while shooting) · AIM · JUMP (in the air: parachute) · bottom bar: tap an item to hold it, FIRE uses it · 🎒 inventory · 🗑 drop · 💬 comms. In vehicles: stick drives · FIRE your gun · CANNON / MG · BAIL to jump out.';
export const HELP = 'In vehicles: W/S drive · A/D steer · click fire · F bail out. On foot: WASD move · mouse/trackpad aim · click fire · hold right-click / E to aim · Space jump · Shift sprint · C/Ctrl crouch · R reload · 1-9 / wheel hotbar · I inventory · F use the gadget in hand · Z drop item · Q switch gun · G grenade · V camera · X x-ray · H medkit · hold T commands · hold B emotes · Tab scores';


const GAME_KEYS = new Set(['KeyH', 'ControlLeft', 'KeyX', 'KeyG', 'KeyV', 'KeyT', 'KeyB', 'KeyC', 'ShiftLeft', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyR', 'KeyQ', 'KeyF', 'KeyE', 'KeyI', 'KeyZ', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Tab',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'ShiftRight', 'Slash', 'Period', 'Comma', 'Numpad0', 'NumpadEnter', 'ControlRight', 'Quote', 'Semicolon']);

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.taps = new Set();   // keys pressed since last consumed (so very quick taps are never missed)
    this.mouse = { dx: 0, dy: 0, b0: false, b2: false, wheel: 0 };
    this.locked = false;
    this.sens = +(localStorage.getItem('fpsg1.sens') || 1);
    this.enabled = false;
    addEventListener('keydown', e => {
      if (!this.enabled) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) this.taps.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    this.hbPick = null;   // hotbar slot tapped/clicked in the HUD (touch, or an unlocked mouse)
    addEventListener('hotbar-pick', e => { this.hbPick = e.detail; });
    addEventListener('blur', () => { this.keys.clear(); this.mouse.b0 = this.mouse.b2 = false; });
    canvas.addEventListener('mousedown', e => {
      if (!this.enabled) return;
      if (!this.locked) { this.lock(); return; }
      if (e.button === 0) { this.mouse.b0 = true; this.taps.add('Mouse0'); }
      if (e.button === 2) { this.mouse.b2 = true; this.taps.add('Mouse2'); }
    });
    addEventListener('mouseup', e => { if (e.button === 0) this.mouse.b0 = false; if (e.button === 2) this.mouse.b2 = false; });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => { if (this.locked) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; } });
    addEventListener('wheel', e => { if (this.locked || (this.enabled && e.target === this.canvas)) this.mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) { this.mouse.b0 = this.mouse.b2 = false; }
      this.onLockChange && this.onLockChange(this.locked);
    });
  }
  lock() { try { const r = this.canvas.requestPointerLock({ unadjustedMovement: true }); if (r && r.catch) r.catch(() => this.canvas.requestPointerLock()); } catch { this.canvas.requestPointerLock(); } }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  k(code) { return this.keys.has(code); }
  tap(code) { const t = this.taps.has(code); this.taps.delete(code); return t; }
  gamepads() { return navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; }
}

function dz(v, d = 0.15) { return Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d); }

function padInput(gp, p, dt, inp) {
  const ax = gp.axes, b = i => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.4);
  inp.fwd += -dz(ax[1] || 0); inp.strafe += dz(ax[0] || 0);
  const lx = dz(ax[2] || 0), ly = dz(ax[3] || 0);
  const zoomF = p.zoom ? 0.3 : 1;
  p.yaw -= lx * Math.abs(lx) * 3.6 * dt * zoomF;
  p.pitch -= ly * Math.abs(ly) * 2.6 * dt * zoomF;
  inp.fire = inp.fire || b(7) || b(5);
  inp.zoom = inp.zoom || b(6);
  inp.jump = inp.jump || b(0);
  inp.crouch = inp.crouch || b(1) || b(10);
  inp.reload = inp.reload || b(2);
  inp.swap = inp.swap || b(3);
  inp.gren = inp.gren || b(4);
  inp.cam = inp.cam || b(13);
  return Math.abs(lx) > 0 || Math.abs(ly) > 0;
}

// Aim style (Controls screen):
//   'hold'     – like most shooters: hold right-click (or E) to aim down sights, release to stop. Default.
//   'toggle'   – right-click / E switches aiming on and off.
//   'trackpad' – two-finger tap starts aiming; while aiming ANY click fires (macOS reports a click with a
//                second finger resting on the pad as a right-click); E or two-finger tap again stops.
export function aimMode() {
  const v = localStorage.getItem('fpsg1.aim');
  return v === 'toggle' || v === 'trackpad' ? v : 'hold';
}

// One-shot actions survive until a simulation tick consumes them (frames can run with zero ticks).
export function latch(prev, inp) {
  // (solo/host only: the sim may run no tick in a fast frame; it clears each one-shot once consumed)
  if (prev) for (const k of ['gren', 'cam', 'xray', 'med', 'cmd', 'emote', 'chute', 'reload', 'slot', 'use', 'dropItem']) if (prev[k] && !inp[k]) inp[k] = prev[k];
  return inp;
}

const WHEEL_KEYS = { KeyT: 'cmd', KeyB: 'emote' };

/** Keyboard + mouse/trackpad (+ gamepad). */
export class P1Controller {
  constructor(input, padIndex = -1) {
    this.in = input; this.padIndex = padIndex; this.label = 'P1';
    this.ads = false; this.crouchT = false; this.b2Aims = false;
    this.wheel = null;            // { kind: 'cmd'|'emote', x, y, sel }
    this.held = null;             // hotbar: gadget in hand (null = your gun)
    this.inv = null;              // open inventory grid: { x, y } cursor
    this.order = [];              // your item order: first 10 = hotbar, the rest = inventory
  }
  poll(p, dt) {
    const I = this.in;
    const ws = p.weapons && p.weapons[p.cur];
    const def = ws ? WEAPONS[ws.id] : null;
    const mode = aimMode();
    const inp = { fwd: 0, strafe: 0, jump: false, fire: false, zoom: false, crouch: false, reload: false, swap: false };

    // ---- radial wheels (hold T = commands, hold B = emotes): mouse picks a slice, release to send
    const T = I.touch && I.touch.active ? I.touch : null;
    const held = Object.keys(WHEEL_KEYS).find(k => I.k(k));
    if (held && !this.wheel) this.wheel = { kind: WHEEL_KEYS[held], key: held, x: 0, y: 0, sel: -1 };
    if (T && T.wheel && !this.wheel) this.wheel = { kind: T.wheel === 'cmd' ? 'cmd' : 'emote', key: null, x: 0, y: 0, sel: -1 };
    if (this.wheel) {
      const w = this.wheel;
      w.x += I.mouse.dx; w.y += I.mouse.dy;
      const r = Math.hypot(w.x, w.y);
      if (r > 120) { w.x *= 120 / r; w.y *= 120 / r; }
      for (let i = 0; i < 8; i++) if (I.tap('Digit' + (i + 1))) { w.sel = i; w.done = true; }
      if (r > 25) w.sel = ((Math.round(Math.atan2(w.x, -w.y) / (Math.PI / 4)) % 8) + 8) % 8;
      I.mouse.dx = I.mouse.dy = 0;
      if (T && T.wheelPick != null) { w.sel = T.wheelPick; w.done = true; T.wheelPick = null; }
      const click = I.tap('Mouse0') || I.tap('Mouse2');
      const open = w.key ? I.k(w.key) : !!(T && T.wheel);
      if (!open || click || w.done) {
        if (T) T.wheel = null;
        if (w.sel >= 0) { if (w.kind === 'cmd') inp.cmd = COMMANDS[w.sel].id; else inp.emote = EMOTES[w.sel].id; }
        this.wheel = null;
        I.mouse.b0 = false; I.mouse.b2 = false;
      }
    }

    // ---- aim
    if (!this.wheel) {
      const tapped2 = I.tap('Mouse2'), tappedE = I.tap('KeyE');
      if (mode === 'hold') this.ads = I.mouse.b2 || I.k('KeyE') || !!(T && T.aim);
      else if (T && T.aim !== this.tAim) { this.ads = T.aim; }
      if (T) this.tAim = T.aim;
      else if (mode === 'toggle') { if (tapped2 || tappedE) this.ads = !this.ads; }
      else {
        if (tapped2) { if (!this.ads) { this.ads = true; this.b2Aims = true; } }
        if (!I.mouse.b2) this.b2Aims = false;
        if (tappedE) this.ads = !this.ads;
      }
    }
    if (ws?.id !== this.adsWeapon) { this.ads = false; this.adsWeapon = ws?.id; }
    if (!p.alive || (ws && ws.reloadUntil)) { this.ads = false; if (T) T.aim = false; }

    // ---- inventory grid (I): the mouse moves a cursor over the slots instead of looking around
    const items = p.alive ? arrange(hotbarItems(p), this.order) : [];
    this.order = orderOf(items, this.order);
    if (I.tap('KeyI') && p.alive && !this.wheel) this.inv = this.inv ? null : { x: 0, y: INV_CELL * 0.9 };
    if (I.hbPick === -2) { I.hbPick = null; if (p.alive) this.inv = this.inv ? null : { x: 0, y: INV_CELL * 0.9 }; }
    if (!p.alive) this.inv = null;
    let hov = -1;
    if (this.inv) {
      const L = invLayout(items.length), W = INV_COLS * INV_CELL / 2, H = L.rows * INV_CELL / 2;
      this.inv.x = Math.max(-W + 1, Math.min(W - 1, this.inv.x + I.mouse.dx)); this.inv.y = Math.max(-H + 1, Math.min(H - 1, this.inv.y + I.mouse.dy));
      I.mouse.dx = I.mouse.dy = 0;
      const cell = Math.floor((this.inv.y + H) / INV_CELL) * INV_COLS + Math.floor((this.inv.x + W) / INV_CELL);
      hov = L.cells[cell] ?? -1;
    }

    // ---- look
    const zoomF = p.zoom && def ? 1 / (def.zoom || def.ads || 1) : 1;
    const s = 0.0022 * I.sens * zoomF;
    p.yaw -= I.mouse.dx * s;
    p.pitch -= I.mouse.dy * s;
    if (T) { p.yaw -= T.look.dx * s * 2.4; p.pitch -= T.look.dy * s * 2.4; T.look.dx = T.look.dy = 0; }
    I.mouse.dx = I.mouse.dy = 0;

    // ---- crouch: hold Left Shift or tap C
    if (I.tap('KeyC')) this.crouchT = !this.crouchT;
    if (!p.alive) this.crouchT = false;

    if (!this.wheel) {
      inp.fwd = (I.k('KeyW') ? 1 : 0) - (I.k('KeyS') ? 1 : 0);
      inp.strafe = (I.k('KeyD') ? 1 : 0) - (I.k('KeyA') ? 1 : 0);
      inp.jump = I.k('Space');
      if (I.tap('Space') && p.drop === 'free') inp.chute = true;   // pull the parachute (latched so a quick tap is never lost)
      const trackpadFire = mode === 'trackpad' && this.ads && I.mouse.b2 && !this.b2Aims;
      inp.fire = I.mouse.b0 || (!p.ride && I.k('KeyF')) || trackpadFire;
      inp.bail = !!p.ride && I.tap('KeyF');
      inp.vfire = !!p.ride && I.k('Space');   // vehicle weapon (cannon / mounted MG) while driving
      inp.reload = I.k('KeyR') || I.tap('KeyR');
      inp.swap = I.k('KeyQ');
      inp.gren = I.tap('KeyG');
      inp.cam = I.tap('KeyV');
      inp.xray = I.tap('KeyX');
      inp.med = I.tap('KeyH');
      if (T) {
        inp.fwd = Math.max(-1, Math.min(1, inp.fwd - T.move.y)); inp.strafe = Math.max(-1, Math.min(1, inp.strafe + T.move.x));
        const tj = T.tap('jump');
        inp.fire = inp.fire || T.held.fire; inp.jump = inp.jump || tj;
        if (tj && p.drop === 'free') inp.chute = true; inp.reload = inp.reload || T.tap('reload');
        inp.swap = inp.swap || T.tap('swap'); inp.gren = inp.gren || T.tap('gren'); inp.cam = inp.cam || T.tap('cam'); inp.xray = inp.xray || T.tap('xray'); inp.med = inp.med || T.tap('med');
        inp.bail = inp.bail || T.tap('bail');
        inp.vfire = inp.vfire || T.held.vfire;
      }
      if (inp.swap) this.held = null;   // Q / SWAP: back to your gun
    }
    // ---- hotbar: pick a slot (keys 1-9/0, wheel, tap, inventory click); the selected item is what you hold.
    // Guns shoot; a gadget in hand is used by the fire button (then you're back on your gun).
    if (p.alive && !this.wheel) {
      const sel = this.held ? items.findIndex(it => it && it.id === this.held) : items.findIndex(it => it && it.k === 'w' && it.i === p.cur);
      const pick = idx => {
        const it = items[idx]; if (!it) return;
        if (idx >= HOTBAR) {   // from the inventory: swap it into the selected hotbar slot
          const into = sel >= 0 && sel < HOTBAR ? sel : HOTBAR - 1;
          [this.order[into], this.order[idx]] = [this.order[idx], this.order[into]];
        }
        if (it.k === 'w') { inp.slot = it.i; this.held = null; p.cur = it.i; p.swapUntil = Math.min(p.swapUntil || 0, 0); } else this.held = it.id;
      };
      for (let n = 0; n < HOTBAR; n++) if (I.tap('Digit' + ((n + 1) % 10))) pick(n);
      const nHot = Math.min(HOTBAR, items.length);
      if (I.mouse.wheel && !this.inv && nHot) {   // next/previous non-empty hotbar slot
        let k = sel >= 0 && sel < HOTBAR ? sel : 0;
        for (let n = 0; n < nHot; n++) { k = (((k + Math.sign(I.mouse.wheel)) % nHot) + nHot) % nHot; if (items[k]) { pick(k); break; } }
      }
      // drop: Z or the 🗑 slot drops the item in hand (in the inventory grid: the one under the cursor)
      let dropIt = null;
      const selNow = this.held ? items.findIndex(it => it && it.id === this.held) : items.findIndex(it => it && it.k === 'w' && it.i === (inp.slot ?? p.cur));   // after this frame's picks
      if (I.tap('KeyZ') || I.hbPick === -1) dropIt = this.inv && hov >= 0 ? items[hov] : items[selNow];
      if (I.hbPick === -1) I.hbPick = null;
      if (dropIt) {
        if (dropIt.k === 'w') { if (p.weapons.length > 1) inp.dropItem = { k: 'w', w: dropIt.id }; }
        else if (['gren', 'med', 'uav', 'drone', 'airstrike', 'nuke'].includes(dropIt.id)) inp.dropItem = { k: 'g', id: dropIt.id };
      }
      if (I.hbPick != null) { pick(I.hbPick); I.hbPick = null; this.inv = null; }
      if (this.held && !items.some(it => it && it.id === this.held)) this.held = null;   // used up (e.g. the last airstrike)
      const fireEdge = (inp.fire && !this.fireWas) || (this.inv && I.tap('Mouse0'));   // latched: a very short click/tap still counts
      this.fireWas = inp.fire;
      if (this.inv) {
        inp.fire = false;
        if (fireEdge) { if (hov >= 0) pick(hov); this.inv = null; }
      } else if (this.held) {
        // a gadget in hand is used with INTERACT, never the fire button: F on desktop (clicks do nothing),
        // on touch the FIRE button turns into the item's action button (THROW, HEAL, LAUNCH...)
        inp.fire = false; this.ads = false;
        const touchUse = !!(T && T.held.fire) && !this.tUseWas;
        const wasted = this.held === 'med' && (Math.ceil(p.hp) >= p.maxHp || !(p.medkits > 0));   // nothing to heal: keep it in hand
        if ((I.tap('KeyF') || touchUse) && !wasted) {
          const k = this.held;
          if (k === 'gren' || k === 'cam' || k === 'xray' || k === 'med') inp[k] = true; else inp.use = k;
          this.held = null;
          this.fireLock = true;   // back on your gun, but it won't fire until you let go
        }
      }
      this.tUseWas = !!(T && T.held.fire);
      if (this.fireLock) { if (!I.mouse.b0 && !I.k('KeyF') && !(T && T.held.fire)) this.fireLock = false; else inp.fire = false; }
    } else { this.held = null; this.fireWas = false; }
    p._hb = { held: this.held, inv: !!this.inv, hov, order: this.order, cx: this.inv ? this.inv.x : 0, cy: this.inv ? this.inv.y : 0 };
    if (!p.alive) for (let i = 0; i < INSERTIONS.length; i++) if (I.tap('Digit' + (i + 1))) { inp.ins = INSERTIONS[i].id; localStorage.setItem('fpsg1.ins', inp.ins); }
    inp.zoom = this.ads;
    inp.crouch = this.crouchT || I.k('ControlLeft') || !!(T && T.crouch);
    inp.sprint = I.k('ShiftLeft') || !!(T && T.move.y < -0.92);
    if (T && !p.alive) { for (const it of INSERTIONS) if (T.tap('ins:' + it.id)) { inp.ins = it.id; localStorage.setItem('fpsg1.ins', it.id); } }
    I.mouse.wheel = 0;
    I.tap('Mouse0');
    const pads = I.gamepads();
    if (this.padIndex >= 0 && pads[this.padIndex]) padInput(pads[this.padIndex], p, dt, inp);
    p.pitch = Math.max(-1.5, Math.min(1.5, p.pitch));
    return inp;
  }
}
