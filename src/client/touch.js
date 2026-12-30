// Touch controls for phones/tablets (landscape). Left half: virtual movement stick. Right half: drag to look.
// Buttons: fire (drag on it to aim while shooting), aim, jump/parachute, crouch, reload, swap, grenade,
// camera, comms + emote wheels, and bail-out while driving.
export const hasTouch = () => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// Main buttons: a compact cluster in the bottom-right corner (px from the edges, so it never drifts into the middle
// of narrow phones). Items/gadgets are on the hotbar (bottom centre); comms + emotes sit behind the 💬 button.
const BTN = [
  // id, icon, label, right px, bottom px, size px
  ['fire', '🔫', 'FIRE', 16, 62, 70],
  ['jump', '⤒', 'JUMP', 20, 8, 46],
  ['aim', '🎯', 'AIM', 92, 10, 44],
  ['crouch', '⤓', 'CROUCH', 96, 68, 38],
  ['reload', '⟳', 'RELOAD', 148, 12, 36],
  ['swap', '⇄', 'SWAP', 150, 60, 36],
  ['bag', '💬', 'COMMS', 26, 144, 34],
  ['bail', '⏏', 'BAIL', 92, 118, 46],
  ['vfire', '💥', 'MOUNT', 90, 8, 52],
];
const TRAY = [['cmd', '📢', 'Commands'], ['emote', '😀', 'Emotes']];

export class TouchControls {
  constructor(root) {
    this.root = root;
    this.move = { x: 0, y: 0 };
    this.look = { dx: 0, dy: 0 };
    this.held = { fire: false };
    this.taps = new Set();
    this.aim = false; this.crouch = false;
    this.wheel = null; this.wheelPick = null;
    this.active = false;
    root.innerHTML = `<div class="tstick"><div class="tsprint">SPRINT</div><div class="tknob"></div><div class="thint">move · push to edge to sprint</div></div>` +
      BTN.map(([id, icon, label, x, y, sz]) => `<div class="tbtn" data-b="${id}" style="right:calc(${x}px + env(safe-area-inset-right));bottom:${y}px;width:${sz}px;height:${sz}px;font-size:${Math.round(sz * 0.38)}px"><span>${icon}</span><i>${label}</i></div>`).join('') +
      `<div class="ttray hidden">${TRAY.map(([id, icon, label]) => `<div class="tbtn titem" data-b="${id}"><span>${icon}</span><i>${label}</i></div>`).join('')}</div>`;
    this.tray = root.querySelector('.ttray');
    this.stick = root.querySelector('.tstick'); this.knob = root.querySelector('.tknob');
    this.touches = new Map();  // touch id -> { kind: 'move'|'look'|'btn', id, x0, y0, x, y }
    const opt = { passive: false };
    root.addEventListener('touchstart', e => this.start(e), opt);
    root.addEventListener('touchmove', e => this.moveT(e), opt);
    root.addEventListener('touchend', e => this.end(e), opt);
    root.addEventListener('touchcancel', e => this.end(e), opt);
    // wheel slices and death-screen insertion options are tappable
    document.addEventListener('touchstart', e => {
      const ins = e.target.closest && e.target.closest('[data-ins]');
      if (ins && this.active) { this.taps.add('ins:' + ins.dataset.ins); }
      const it = e.target.closest && e.target.closest('.witem');
      if (it && this.wheel) { e.preventDefault(); this.wheelPick = [...it.parentNode.querySelectorAll('.witem')].indexOf(it); }
    }, opt);
  }

  setActive(on) { this.active = on; this.root.classList.toggle('hidden', !on); document.body.classList.toggle('touchmode', on); }

  // vehicle buttons appear only while you drive: BAIL always, the vehicle gun on tank (CANNON) / jeep (MG);
  // on the boat the normal FIRE button fires its machine gun
  // with a gadget selected, the FIRE button becomes that item's action button (icon + THROW / HEAL / LAUNCH ...)
  setInteract(icon, label) {
    const key = icon ? icon + label : '';
    if (key === this.interactKey) return;
    this.interactKey = key;
    const b = this.root.querySelector('[data-b="fire"]');
    if (!this.fireHTML) this.fireHTML = b.innerHTML;
    b.classList.toggle('interact', !!icon);
    b.innerHTML = icon ? `<span>${icon}</span><i>${label}</i>` : this.fireHTML;
  }

  setVehicle(kind) {
    if (kind === this.vkind) return;
    this.vkind = kind;
    this.root.classList.toggle('invehicle', !!kind);
    this.root.classList.toggle('inboat', kind === 'boat');
    const vb = this.root.querySelector('[data-b="vfire"]');
    if (vb && kind) { vb.querySelector('span').textContent = kind === 'tank' ? '💥' : '🔫'; vb.querySelector('i').textContent = kind === 'tank' ? 'CANNON' : 'MG'; }
  }

  start(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const b = t.target.closest && t.target.closest('.tbtn');
      // hotbar / inventory slots live in the HUD underneath this layer: forward taps on them
      if (!b) {
        const slot = document.elementsFromPoint(t.clientX, t.clientY).map(el => el.closest && el.closest('[data-slot]')).find(Boolean);
        if (slot) { dispatchEvent(new CustomEvent('hotbar-pick', { detail: +slot.dataset.slot })); continue; }
      }
      if (b) {
        const id = b.dataset.b;
        b.classList.add('on');
        if (id === 'fire') this.held.fire = true;
        else if (id === 'vfire') this.held.vfire = true;
        else if (id === 'aim') this.aim = !this.aim;
        else if (id === 'crouch') this.crouch = !this.crouch;
        else if (id === 'bag') this.tray.classList.toggle('hidden');
        else if (id === 'cmd' || id === 'emote') { this.wheel = this.wheel ? null : id; this.tray.classList.add('hidden'); }
        else { this.taps.add(id); if (b.classList.contains('titem')) this.tray.classList.add('hidden'); }
        this.touches.set(t.identifier, { kind: 'btn', id, el: b, x: t.clientX, y: t.clientY });
        continue;
      }
      const left = t.clientX < innerWidth * 0.42;
      if (left) {
        this.touches.set(t.identifier, { kind: 'move', x0: t.clientX, y0: t.clientY });
        this.stick.style.left = (t.clientX - 60) + 'px'; this.stick.style.top = (t.clientY - 60) + 'px';
        this.stick.classList.add('on');
      } else this.touches.set(t.identifier, { kind: 'look', x: t.clientX, y: t.clientY });
    }
  }

  moveT(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const s = this.touches.get(t.identifier);
      if (!s) continue;
      if (s.kind === 'move') {
        let dx = t.clientX - s.x0, dy = t.clientY - s.y0;
        const r = Math.hypot(dx, dy), max = 55;
        if (r > max) { dx *= max / r; dy *= max / r; }
        this.move.x = dx / max; this.move.y = dy / max;
        this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
        this.stick.classList.toggle('sprinting', this.move.y < -0.92);
      } else {
        // look: from the right-half drag area, or while holding the fire button (aim while shooting)
        if (s.kind === 'look' || s.id === 'fire') { this.look.dx += t.clientX - s.x; this.look.dy += t.clientY - s.y; }
        s.x = t.clientX; s.y = t.clientY;
      }
    }
  }

  end(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const s = this.touches.get(t.identifier);
      if (!s) continue;
      if (s.kind === 'move') { this.move.x = this.move.y = 0; this.knob.style.transform = ''; this.stick.classList.remove('on', 'sprinting'); }
      if (s.kind === 'btn') { s.el.classList.remove('on'); if (s.id === 'fire') this.held.fire = false; if (s.id === 'vfire') this.held.vfire = false; }
      this.touches.delete(t.identifier);
    }
  }

  tap(id) { const v = this.taps.has(id); this.taps.delete(id); return v; }
}

// Portrait warning + fullscreen/landscape lock (where the browser allows it).
export function setupOrientation(overlay) {
  const check = () => overlay.classList.toggle('hidden', !(hasTouch() && innerHeight > innerWidth));
  addEventListener('resize', check); addEventListener('orientationchange', check); check();
}
export async function goFullscreenLandscape() {
  if (!hasTouch()) return;
  try { if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* iOS Safari */ }
  try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch { /* not supported */ }
}
