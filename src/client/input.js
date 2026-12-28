// Keyboard / mouse / gamepad input. Produces per-player input objects and applies look rotation.
import { WEAPONS } from '../sim/weapons.js';

const GAME_KEYS = new Set(['KeyC', 'ShiftLeft', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyR', 'KeyQ', 'KeyF', 'KeyE', 'Digit1', 'Digit2', 'Tab',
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
    addEventListener('blur', () => { this.keys.clear(); this.mouse.b0 = this.mouse.b2 = false; });
    canvas.addEventListener('mousedown', e => {
      if (!this.enabled) return;
      if (!this.locked) { this.lock(); return; }
      if (e.button === 0) this.mouse.b0 = true;
      if (e.button === 2) { this.mouse.b2 = true; this.taps.add('Mouse2'); }
    });
    addEventListener('mouseup', e => { if (e.button === 0) this.mouse.b0 = false; if (e.button === 2) this.mouse.b2 = false; });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => { if (this.locked) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; } });
    addEventListener('wheel', e => { if (this.locked) this.mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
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
  inp.swap = inp.swap || b(3) || b(4);
  return Math.abs(lx) > 0 || Math.abs(ly) > 0;
}

/** Player 1: WASD + mouse (+ gamepad #2 if two pads). */
export class P1Controller {
  constructor(input, padIndex = -1) { this.in = input; this.padIndex = padIndex; this.label = 'P1'; this.ads = false; this.crouchT = false; }
  poll(p, dt) {
    const I = this.in;
    // Aim: quick right-click / two-finger click / E toggles; holding right-click aims while held.
    const b2 = I.mouse.b2;
    if (I.tap('Mouse2')) { this.b2Down = performance.now(); this.ads = !this.ads; }
    if (!b2 && this.b2 && performance.now() - this.b2Down > 300) this.ads = false;
    if (I.tap('KeyE')) this.ads = !this.ads;
    this.b2 = b2;
    const ws = p.weapons && p.weapons[p.cur];
    if (!p.alive || (ws && ws.reloadUntil) || ws?.id !== this.adsWeapon) { if (ws?.id !== this.adsWeapon) this.ads = false; this.adsWeapon = ws?.id; }
    if (!p.alive || (ws && ws.reloadUntil)) this.ads = false;
    // Crouch: hold Left Shift, or tap C to toggle.
    if (I.tap('KeyC')) this.crouchT = !this.crouchT;
    if (!p.alive) this.crouchT = false;
    const def = ws ? WEAPONS[ws.id] : null;
    const zoomF = p.zoom && def ? 1 / (def.zoom || def.ads || 1) : 1;
    const s = 0.0022 * I.sens * zoomF;
    p.yaw -= I.mouse.dx * s;
    p.pitch -= I.mouse.dy * s;
    I.mouse.dx = I.mouse.dy = 0;
    const inp = {
      fwd: (I.k('KeyW') ? 1 : 0) - (I.k('KeyS') ? 1 : 0),
      strafe: (I.k('KeyD') ? 1 : 0) - (I.k('KeyA') ? 1 : 0),
      jump: I.k('Space'),
      fire: I.mouse.b0 || I.k('KeyF'),
      zoom: this.ads,
      crouch: this.crouchT || I.k('ShiftLeft'),
      reload: I.k('KeyR'),
      swap: I.k('KeyQ') || I.mouse.wheel !== 0,
    };
    // number keys select a slot directly
    if (I.k('Digit1') && p.cur !== 0) inp.swap = true;
    if (I.k('Digit2') && p.cur !== 1) inp.swap = true;
    I.mouse.wheel = 0;
    const pads = I.gamepads();
    if (this.padIndex >= 0 && pads[this.padIndex]) padInput(pads[this.padIndex], p, dt, inp);
    p.pitch = Math.max(-1.5, Math.min(1.5, p.pitch));
    return inp;
  }
}

/**
 * Player 2 (split-screen): arrow keys move/turn, Enter = fire, Right Shift = jump, / = switch gun.
 * Reload is automatic; aim assist handles up/down aiming. Gamepad #1 also works.
 */
export class P2Controller {
  constructor(input, padIndex = 0) { this.in = input; this.padIndex = padIndex; this.turnV = 0; this.label = 'P2'; }
  poll(p, dt) {
    const I = this.in;
    const turn = (I.k('ArrowLeft') ? 1 : 0) - (I.k('ArrowRight') ? 1 : 0);
    // smooth turn acceleration: precise taps, fast long turns
    const target = turn * 3.2;
    this.turnV += (target - this.turnV) * Math.min(1, dt * (turn ? 7 : 20));
    p.yaw += this.turnV * dt;
    const inp = {
      fwd: (I.k('ArrowUp') ? 1 : 0) - (I.k('ArrowDown') ? 1 : 0),
      strafe: (I.k('Period') ? 1 : 0) - (I.k('Comma') ? 1 : 0),
      jump: I.k('ShiftRight'),
      crouch: I.k('ControlRight') || I.k('AltRight'),
      fire: I.k('Enter') || I.k('NumpadEnter') || I.k('Numpad0'),
      zoom: false,
      reload: false,
      swap: I.k('Slash') || I.k('Quote'),
    };
    const pads = I.gamepads();
    const usedStick = this.padIndex >= 0 && pads[this.padIndex] ? padInput(pads[this.padIndex], p, dt, inp) : false;
    // keyboard player: level the view gently (aim assist does vertical aiming)
    if (!usedStick) p.pitch *= Math.exp(-dt * 3);
    p.pitch = Math.max(-1.5, Math.min(1.5, p.pitch));
    return inp;
  }
}
