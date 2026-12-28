// Touch controls for phones/tablets (landscape). Left half: virtual movement stick. Right half: drag to look.
// Buttons: fire (drag on it to aim while shooting), aim, jump/parachute, crouch, reload, swap, grenade,
// camera, comms + emote wheels, and bail-out while driving.
export const hasTouch = () => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

const BTN = [
  // id, label, x(right%), y(bottom%), size
  ['fire', '🔥', 9, 26, 92],
  ['aim', '🎯', 24, 12, 60],
  ['jump', '⤒', 9, 6, 58],
  ['crouch', '⤓', 22, 32, 50],
  ['reload', '⟳', 36, 12, 48],
  ['swap', '⇄', 36, 28, 48],
  ['gren', '💣', 9, 50, 48],
  ['cam', '📷', 21, 52, 44],
  ['xray', '👁', 33, 58, 44],
  ['med', '➕', 45, 52, 44],
  ['bail', 'F', 33, 44, 48],
  ['cmd', '📢', 3, 72, 42],
  ['emote', '😀', 3, 61, 42],
];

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
    root.innerHTML = `<div class="tstick"><div class="tknob"></div></div>` +
      BTN.map(([id, label, x, y, sz]) => `<div class="tbtn" data-b="${id}" style="right:${x}%;bottom:${y}%;width:${sz}px;height:${sz}px;font-size:${Math.round(sz * 0.42)}px">${label}</div>`).join('');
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

  setVehicle(inVehicle) { this.root.classList.toggle('invehicle', !!inVehicle); }

  start(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const b = t.target.closest && t.target.closest('.tbtn');
      if (b) {
        const id = b.dataset.b;
        b.classList.add('on');
        if (id === 'fire') this.held.fire = true;
        else if (id === 'aim') this.aim = !this.aim;
        else if (id === 'crouch') this.crouch = !this.crouch;
        else if (id === 'cmd' || id === 'emote') this.wheel = this.wheel ? null : id;
        else this.taps.add(id);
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
      if (s.kind === 'move') { this.move.x = this.move.y = 0; this.knob.style.transform = ''; this.stick.classList.remove('on'); }
      if (s.kind === 'btn') { s.el.classList.remove('on'); if (s.id === 'fire') this.held.fire = false; }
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
