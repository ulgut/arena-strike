// Victory extraction cinematic (winning team only; losers go straight to the leaderboard):
//   fade to black -> look around a battlefield of fallen enemies -> the extraction heli lands next to you,
//   then four more -> board the main heli (teammates take the others) -> lift off -> watch the squad fly
//   off into the sunset -> leaderboard. The Skip button (or Enter) skips — never clicks/Space, which you're
//   still mashing when the match ends.
import * as THREE from 'three';
import { makeHeli } from './models.js';

const ease = t => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

export class Victory {
  constructor({ renderer, state, myId, myTeam, onDone, sfx, setBanner }) {
    Object.assign(this, { r: renderer, st: state, myId, myTeam, onDone, sfx, setBanner });
    this.t = 0; this.done = false;
    this.fade = document.getElementById('cinefade');
    const me = state.players.get(myId);
    const world = state.world;
    this.me = me;
    // battlefield: everyone not on our team lies where they fell
    this.r.forceDead = new Set([...state.players.values()].filter(p => p.team !== myTeam).map(p => p.id));
    this.r.keepCorpses = true;
    // landing zones: an open, flat spot near the player for the main heli, four more around it
    // a landing zone must be flat and clear for the whole rotor disc (~9 m) up to ~8 m high
    const open = (x, z) => {
      const y = world.groundBelow(x, 60, z);
      if (Math.abs(x) > world.half - 14 || Math.abs(z) > world.half - 14) return null;
      for (const r of [0, 3, 6, 9]) for (let a = 0; a < 8; a++) {
        const px = x + Math.cos(a * Math.PI / 4) * r, pz = z + Math.sin(a * Math.PI / 4) * r;
        if (Math.abs(world.groundBelow(px, 60, pz) - y) > 0.6 || world.collide(px, y + 0.3, pz, 1.5, 8)) return null;
      }
      return y;
    };
    const find = (cx, cz, minR, maxR, avoid) => {
      for (let i = 0; i < 400; i++) {
        const r = minR + (maxR - minR) * (i / 400), a = i * 2.39996;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        if (avoid.some(p => Math.hypot(p.x - x, p.z - z) < 20)) continue;
        const y = open(x, z);
        if (y !== null) return { x, y, z };
      }
      return { x: cx + minR, y: world.groundBelow(cx + minR, 60, cz), z: cz };
    };
    const lzs = [];
    lzs.push(find(me.x, me.z, 8, 70, []));
    for (let k = 0; k < 4; k++) lzs.push(find(lzs[0].x, lzs[0].z, 20, 90, lzs));
    // sunset direction (flight path out), helis arrive from the opposite side
    const sd = state.map.theme.sunDir; const sl = Math.hypot(sd[0], sd[2]) || 1;
    this.sun = { x: sd[0] / sl, z: sd[2] / sl };
    const team = myTeam;
    this.helis = lzs.map((lz, i) => {
      const m = makeHeli(team); m.visible = false;
      const yaw = Math.atan2(-this.sun.x, -this.sun.z);   // nose toward the sunset
      m.rotation.y = yaw; renderer.scene.add(m);
      return { m, lz, yaw, arrive: 1.6 + i * 1.3, from: { x: lz.x - this.sun.x * 160, z: lz.z - this.sun.z * 160 } };
    });
    this.teammates = [...state.players.values()].filter(p => p.team === myTeam && p.id !== myId).map(p => p.id);
    sfx('win');
    this.setBanner('<div class="vic-title">VICTORY</div><div class="vic-sub">Extraction inbound · look around</div>');
    this.skip = e => { if (e.code === 'Enter' || e.code === 'NumpadEnter') this.finish(); };
    this.skipBtn = document.createElement('button');
    this.skipBtn.className = 'vic-skip'; this.skipBtn.textContent = 'Skip ▶';
    this.skipBtn.onclick = () => this.finish();
    setTimeout(() => { if (this.done) return; addEventListener('keydown', this.skip); document.body.appendChild(this.skipBtn); }, 2000);
  }

  // returns true while the cinematic is running
  update(dt) {
    if (this.done) return false;
    const t = (this.t += dt);
    const r = this.r;
    // fades
    let black = 0;
    if (t < 0.7) black = t / 0.7; else if (t < 1.5) black = 1 - (t - 0.7) / 0.8;
    else if (t > 12 && t < 12.5) black = (t - 12) / 0.5; else if (t >= 12.5 && t < 13.2) black = 1 - (t - 12.5) / 0.7;
    else if (t > 21 && t < 21.8) black = (t - 21) / 0.8;
    this.fade.style.opacity = Math.max(0, Math.min(1, black)).toFixed(3);
    if (t > 0.7) r.cineBars = true;

    // helicopters: fly in, flare, land; later lift off and fly into the sunset
    for (const [i, h] of this.helis.entries()) {
      const u = h.m.userData;
      u.rotor.rotation.y += dt * (t > h.arrive + 5.5 && t < 13.5 ? 18 : 30);
      u.tail.rotation.x += dt * 40;
      if (t < h.arrive) continue;
      h.m.visible = true;
      const k = Math.min(1, (t - h.arrive) / 5.5);
      if (t < 13.5) {
        const e = ease(k);
        const x = lerp(h.from.x, h.lz.x, e), z = lerp(h.from.z, h.lz.z, e);
        const y = h.lz.y + 1.95 + (1 - e) * 55 + (k < 1 ? 0 : 0);
        h.m.position.set(x, y, z);
        h.m.rotation.x = k < 0.85 ? -0.12 * (1 - k) : 0.18 * (1 - k) * 6 * (k - 0.85);   // nose down while flying, flare to land
        if (!h.landedSfx && k > 0.05) { h.landedSfx = true; this.sfx('chopper', this.r.audioAt(h.lz.x, h.lz.z, this.st)); }
        u.ramp.rotation.x += ((k >= 1 ? 0.32 : -Math.PI / 2) - u.ramp.rotation.x) * Math.min(1, dt * 2);
      } else {
        // lift off, then accelerate toward the sunset and climb
        const lt = t - 13.5, up = Math.min(1, lt / 2.5);
        const fly = Math.max(0, lt - 2) ** 2 * 3.5;
        h.m.position.set(h.lz.x + this.sun.x * fly, h.lz.y + 1.95 + ease(up) * 14 + Math.max(0, lt - 2) * 4, h.lz.z + this.sun.z * fly);
        h.m.rotation.x = -Math.min(0.25, Math.max(0, lt - 2) * 0.1);
        u.ramp.rotation.x += (-Math.PI / 2 - u.ramp.rotation.x) * Math.min(1, dt * 2);
      }
    }
    if (t > 7.5 && !this.chopperMsg) { this.chopperMsg = true; this.setBanner('<div class="vic-title">VICTORY</div><div class="vic-sub">Get to the chopper!</div>'); }

    // camera: look around (player's own eyes) -> inside the main heli -> ground shot of the squad flying off
    const main = this.helis[0].m;
    if (t < 12.5) r.cine = null;
    else if (t < 16.5) {
      // inside the main heli, looking out the open rear ramp
      if (!this.boarded) { this.boarded = true; r.hideIds = new Set([this.myId, ...this.teammates]); this.setBanner('<div class="vic-sub">Wheels up.</div>'); }
      const fx = -Math.sin(main.rotation.y), fz = -Math.cos(main.rotation.y);
      r.cine = { pos: new THREE.Vector3(main.position.x + fx * 1.8, main.position.y + 0.15, main.position.z + fz * 1.8),
        look: new THREE.Vector3(main.position.x - fx * 10, main.position.y - 1.5, main.position.z - fz * 10) };
    } else {
      // ground camera at the landing zone, watching them fly into the sun
      const lz = this.helis[0].lz;
      if (!this.groundShot) { this.groundShot = true; this.setBanner('<div class="vic-title">MISSION ACCOMPLISHED</div>'); }
      const avg = this.helis.reduce((a, h) => a.add(h.m.position), new THREE.Vector3()).multiplyScalar(1 / this.helis.length);
      r.cine = { pos: new THREE.Vector3(lz.x - this.sun.x * 18, lz.y + 3, lz.z - this.sun.z * 18), look: avg };
    }
    if (t > 21.8) this.finish();
    return true;
  }

  finish() {
    if (this.done) return;
    this.done = true;
    removeEventListener('keydown', this.skip); this.skipBtn.remove();
    for (const h of this.helis) this.r.scene && this.r.scene.remove(h.m);
    Object.assign(this.r, { cine: null, cineBars: false, forceDead: null, keepCorpses: false, hideIds: null });
    this.fade.style.opacity = 0;
    this.setBanner('');
    this.onDone();
  }
}
