// DOM heads-up display: per-viewport crosshair/health/ammo/powerups + shared score bar, killfeed, scoreboard.
import { TEAMS, STREAK_REWARDS, COMMANDS, EMOTES } from '../sim/constants.js';
import { KILL_NAMES, GREN_MAX } from '../sim/gadgets.js';
import { INSERTIONS } from '../sim/vehicles.js';
import { WEAPONS } from '../sim/weapons.js';
import { hotbarItems, itemStatus, ITEM_INFO, itemName, fullHealth, arrange, invLayout, HOTBAR, INV_COLS, INV_CELL } from './hotbar.js';
import { wid } from './render.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const POWER_INFO = { speed: ['⚡', 'Speed', '#33ddff'], damage: ['💥', 'Damage', '#ff4444'], rapid: ['🔥', 'Rapid', '#ffd033'] };

export class Hud {
  constructor(root) {
    this.root = root;
    root.innerHTML = `
      <div id="scorebar"></div>
      <div id="killfeed"></div>
      <div id="views"></div>
      <div id="scoreboard" class="hidden"></div>
      <div id="netinfo"></div>
      <div id="nukebar" class="hidden"></div>
      <div id="comms"></div>`;
    this.scorebar = root.querySelector('#scorebar');
    this.killfeed = root.querySelector('#killfeed');
    this.viewsEl = root.querySelector('#views');
    this.scoreboard = root.querySelector('#scoreboard');
    this.netinfo = root.querySelector('#netinfo');
    this.nukebar = root.querySelector('#nukebar');
    this.comms = root.querySelector('#comms');
    this.pings = [];
    this.views = [];
    this.feed = [];
  }

  setViews(pids, labels = []) {
    this.viewsEl.innerHTML = '';
    this.views = pids.map((pid, i) => {
      const el = document.createElement('div');
      el.className = 'vhud';
      el.style.left = pids.length === 2 ? (i * 50) + '%' : '0';
      el.style.width = pids.length === 2 ? '50%' : '100%';
      el.innerHTML = `
        <div class="vignette"></div><div class="scope" style="--d:${pids.length === 2 ? 'min(94vh, 48vw)' : 'min(94vh, 96vw)'}"><div class="lens"><svg viewBox="-100 -100 200 200">
          <defs>
            <radialGradient id="lg${i}"><stop offset="0.62" stop-color="#000" stop-opacity="0"/><stop offset="0.9" stop-color="#05080c" stop-opacity="0.35"/><stop offset="1" stop-color="#000" stop-opacity="0.92"/></radialGradient>
            <radialGradient id="lt${i}" cx="0.38" cy="0.3" r="0.8"><stop offset="0" stop-color="#bfe3ff" stop-opacity="0.10"/><stop offset="0.5" stop-color="#7fb4ff" stop-opacity="0.03"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
          </defs>
          <circle r="100" fill="url(#lt${i})"/><circle r="100" fill="url(#lg${i})"/>
          <g fill="#06080b">
            <rect x="-100" y="-2" width="62" height="4"/><rect x="38" y="-2" width="62" height="4"/>
            <rect x="-2" y="38" width="4" height="62"/><rect x="-2" y="-100" width="4" height="62"/>
          </g>
          <g stroke="#06080b" stroke-width="0.45">
            <line x1="-38" y1="0" x2="-2.2" y2="0"/><line x1="2.2" y1="0" x2="38" y2="0"/>
            <line x1="0" y1="-38" x2="0" y2="-2.2"/><line x1="0" y1="2.2" x2="0" y2="38"/>
            ${[-30, -22.5, -15, -7.5, 7.5, 15, 22.5, 30].map(d => `<line x1="${d}" y1="-1.3" x2="${d}" y2="1.3"/>`).join('')}
          </g>
          <g stroke="#06080b" stroke-width="0.55" fill="#06080b" font-family="system-ui, sans-serif" font-size="3" font-weight="700">
            ${[[7, 7, 1], [13, 5.5, 2], [19, 4, 3], [25, 2.6, 4]].map(([y, w, n]) => `<line x1="${-w}" y1="${y}" x2="${w}" y2="${y}"/><text x="${w + 1.6}" y="${y + 1}" stroke="none">${n}</text>`).join('')}
          </g>
          <circle r="0.75" fill="#ff3030"/>
          <circle r="98.5" fill="none" stroke="#0a0d12" stroke-width="3"/><circle r="96.6" fill="none" stroke="#6f93b8" stroke-opacity="0.35" stroke-width="0.6"/></svg>
          <div class="sc-range"></div><div class="sc-zoom"></div></div></div>
        <div class="dmgind"></div>
        <div class="adsdot"></div>
        <div class="xhair"><i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><b></b></div>
        <div class="hitm">✕</div>
        <div class="tag">${esc(labels[i] || '')}</div>
        <canvas class="minimap" width="340" height="340"></canvas>
        <div class="ridebar"></div><div class="dropbar"></div><div class="powers"></div><div class="crouchind">CROUCHED</div>
        <div class="streak"></div>
        <div class="center"></div>
        <div class="death hidden"></div>
        <div class="bottom-left"><div class="hpnum"></div><div class="bars"><div class="hpbar"><i></i></div><div class="shbar"><i></i></div></div></div>
        <div class="wheel hidden"></div>
        <div class="bottom-right"><div class="wname"></div><div class="ammo"></div></div>
        <div class="hotbar"></div><div class="invgrid hidden"></div>
        <div class="prot hidden">SPAWN PROTECTED</div>`;
      this.viewsEl.appendChild(el);
      const q = s => el.querySelector(s);
      return {
        pid, el, xhair: q('.xhair'), hitm: q('.hitm'), hp: q('.hpnum'), hpbar: q('.hpbar i'), shbar: q('.shbar i'), shwrap: q('.shbar'),
        wname: q('.wname'), ammo: q('.ammo'), hotbar: q('.hotbar'), invgrid: q('.invgrid'), powers: q('.powers'), streak: q('.streak'), center: q('.center'),
        mm: q('.minimap'), mmT: 0, ridebar: q('.ridebar'), dropbar: q('.dropbar'), wheel: q('.wheel'), wheelKey: null,
        death: q('.death'), adsdot: q('.adsdot'), vignette: q('.vignette'), scope: q('.scope'), lens: q('.lens'), scRange: q('.sc-range'), scZoom: q('.sc-zoom'), dmgind: q('.dmgind'), prot: q('.prot'),
        hitT: 0, centerT: 0, vigT: 0, last: {},
      };
    });
  }

  // Pre-render the top-down map once (height-shaded); teammates are drawn on top each update.
  setMap(map) {
    // the whole map at ~3 px/m; the minimap shows a window of it around you (big maps)
    const S = Math.min(2048, Math.ceil(map.size * 3)), c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    const k = S / map.size, h = map.size / 2;
    x.fillStyle = '#0d1016'; x.fillRect(0, 0, S, S);
    const shade = y => { const t = Math.max(0, Math.min(1, (y - map.floorY) / 13)); const v = 40 + t * 150; return `rgb(${v * 0.85 | 0},${v * 0.92 | 0},${v | 0})`; };
    const boxes = map.boxes.filter(b => !b.noCollide).sort((a, b) => a.maxY - b.maxY);
    for (const b of boxes) {
      x.fillStyle = shade(b.maxY);
      x.fillRect((b.minX + h) * k, (b.minZ + h) * k, Math.max(1, (b.maxX - b.minX) * k), Math.max(1, (b.maxZ - b.minZ) * k));
    }
    this.mapBg = c; this.mapK = k; this.mapHalf = h;
  }

  drawMinimap(v, p, state) {
    if (!this.mapBg) return;
    const x = v.mm.getContext('2d'), S = v.mm.width, k = this.mapK, h = this.mapHalf;
    const VIEW = Math.min(h * 2, 220);   // metres shown across the minimap, centred on you (clamped to the map)
    const ox = Math.max(-h, Math.min(h - VIEW, p.x - VIEW / 2)), oz = Math.max(-h, Math.min(h - VIEW, p.z - VIEW / 2)), kv = S / VIEW;
    const X = wx => (wx - ox) * kv, Z = wz => (wz - oz) * kv;
    x.clearRect(0, 0, S, S);
    x.globalAlpha = 0.85; x.drawImage(this.mapBg, (ox + h) * k, (oz + h) * k, VIEW * k, VIEW * k, 0, 0, S, S); x.globalAlpha = 1;
    const arrow = (px, pz, yaw, color, size, outline) => {
      x.save(); x.translate(X(px), Z(pz)); x.rotate(-yaw);
      x.beginPath(); x.moveTo(0, -size); x.lineTo(size * 0.7, size * 0.75); x.lineTo(0, size * 0.35); x.lineTo(-size * 0.7, size * 0.75); x.closePath();
      x.fillStyle = color; x.fill(); x.lineWidth = 2; x.strokeStyle = outline; x.stroke(); x.restore();
    };
    for (const q of state.players.values()) {
      if (q.id === p.id || q.team !== p.team || !q.alive) continue;   // teammates only
      arrow(q.x, q.z, q.yaw, TEAMS[q.team].css, 9, '#000');
    }
    // intel from recon drone / security cameras: enemies as red dots
    const rv = state.revealedFor ? state.revealedFor(p.team) : null;
    if (rv) for (const id of rv) {
      const q = state.players.get(id); if (!q || !q.alive) continue;
      x.beginPath(); x.arc(X(q.x), Z(q.z), 6, 0, 7); x.fillStyle = TEAMS[q.team].css; x.fill(); x.lineWidth = 2; x.strokeStyle = '#000'; x.stroke();
    }
    for (const e of state.ents || []) {
      if (e[6] !== p.team) continue;
      if (e[0] === 'c') { x.fillStyle = '#fff'; x.fillRect(X(e[2]) - 4, Z(e[4]) - 4, 8, 8); }
      if (e[0] === 'd') { x.beginPath(); x.arc(X(e[2]), Z(e[4]), 5, 0, 7); x.strokeStyle = '#fff'; x.lineWidth = 2; x.stroke(); }
    }
    const now = performance.now();
    for (const pg of this.pings) {
      if (pg.team !== p.team || now > pg.until) continue;
      const ph = ((now / 600) % 1);
      x.beginPath(); x.arc(X(pg.x), Z(pg.z), 6 + ph * 18, 0, 7); x.strokeStyle = `rgba(255,220,80,${1 - ph})`; x.lineWidth = 3; x.stroke();
      x.font = '20px system-ui'; x.textAlign = 'center'; x.fillText(pg.icon, X(pg.x), Z(pg.z) - 10);
    }
    this.pings = this.pings.filter(pg => now < pg.until);
    if (p.alive) arrow(p.x, p.z, p.yaw, '#ffffff', 12, '#000');
  }

  message(pid, html, dur = 2) {
    const v = this.views.find(v => v.pid === pid);
    if (!v) return;
    v.center.innerHTML = html; v.center.style.opacity = 1; v.centerT = dur;
  }

  hitmarker(pid, head) {
    const v = this.views.find(v => v.pid === pid);
    if (!v) return;
    v.hitT = 0.18; v.hitm.classList.toggle('head', !!head);
  }

  hurt(pid, fromX, fromZ, p) {
    const v = this.views.find(v => v.pid === pid);
    if (!v) return;
    v.vigT = 0.5;
    // directional indicator
    const ang = Math.atan2(-(fromX - p.x), -(fromZ - p.z)) - p.yaw;
    const el = document.createElement('div');
    el.className = 'arc';
    el.style.transform = `rotate(${-ang}rad)`;
    v.dmgind.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  addKill(state, ev) {
    const k = ev.k && state.players.get(ev.k), vv = state.players.get(ev.v);
    if (!vv) return;
    const name = p => `<span style="color:${TEAMS[p.team].css}">${esc(p.name)}</span>`;
    const wname = KILL_NAMES[ev.w] || (WEAPONS[ev.w] ? WEAPONS[ev.w].name : '');
    const html = k && k !== vv ? `${name(k)} <span class="w">[${esc(wname)}${ev.h ? ' ◎' : ''}]</span> ${name(vv)}${ev.m != null ? ` <span class="m">${ev.m} m</span>` : ''}` : `${name(vv)} <span class="w">[fell]</span>`;
    const el = document.createElement('div'); el.className = 'kf'; el.innerHTML = html;
    this.killfeed.prepend(el);
    while (this.killfeed.children.length > 6) this.killfeed.lastChild.remove();
    setTimeout(() => el.classList.add('fade'), 5000);
    setTimeout(() => el.remove(), 6000);
  }

  update(state, dt) {
    // score bar
    const sc = state.teamScores;
    const meP = this.views[0] && state.players.get(this.views[0].pid);
    const myTeam = meP ? meP.team : -1;
    const tl = state.timeLeft;
    const clock = tl == null ? '' : `<div class="clock ${tl < 60 ? 'low' : ''}">${Math.floor(tl / 60)}:${String(Math.floor(tl % 60)).padStart(2, '0')}</div>`;
    const order = state.ffa ? sc.map((s, t) => t).sort((a, b) => sc[b] - sc[a]).filter((t, i) => i < 3 || t === myTeam) : sc.map((s, t) => t);
    const label = t => state.ffa ? esc(([...state.players.values()].find(p => p.team === t) || { name: '?' }).name) : TEAMS[t].name;
    const html = clock + order.map(t => [sc[t], t]).map(([s, t]) => `<div class="team ${t === myTeam ? 'mine' : ''}" style="--c:${TEAMS[t].css}">${t === myTeam ? '<span class="you">YOU</span>' : ''}<span class="tn">${label(t)}</span><span class="ts">${s}</span><div class="tp"><i style="width:${Math.min(100, s / state.killTarget * 100)}%"></i></div></div>`).join('') +
      `<div class="target">${state.killTarget ? 'First to ' + state.killTarget : 'Most kills wins'}</div>`;
    if (html !== this._sb) { this.scorebar.innerHTML = html; this._sb = html; }

    const touch = document.body.classList.contains('touchmode');   // wording: on-screen buttons vs keys
    for (const v of this.views) {
      const p = state.players.get(v.pid);
      if (!p) continue;
      const w = wid(p), def = WEAPONS[w];
      const ws = p.weapons ? p.weapons[p.cur] : null;
      // health
      const hp = Math.max(0, Math.ceil(p.hp));
      set(v, 'hp', v.hp, `${hp}<small>${p.shield > 0 ? ' +' + Math.ceil(p.shield) : ''}</small>`);
      v.hpbar.style.width = (100 * Math.max(0, p.hp) / p.maxHp) + '%';
      v.hpbar.style.background = p.hp / p.maxHp < 0.3 ? '#ff4d4d' : '#f3f3f3';
      v.shwrap.style.display = p.shield > 0 ? '' : 'none';
      v.shbar.style.width = Math.min(100, p.shield / 2) + '%';
      // ammo
      set(v, 'wname', v.wname, def.name);
      const reloading = ws && ws.reloadUntil > state.time;
      const rapid = p.power && p.power.rapid > state.time;
      set(v, 'ammo', v.ammo, reloading ? '<span class="rl">RELOADING</span>' : ws ? `${rapid ? '∞' : ws.mag}<small class="${ws.reserve === 0 ? 'out' : ''}">/${ws.reserve == null ? '∞' : ws.reserve}</small>` : '');
      this.drawHotbar(v, p, state);
      // powerups
      let pw = '';
      for (const k of ['speed', 'damage', 'rapid']) {
        const until = p.power && p.power[k];
        if (until > state.time) pw += `<div class="pw" style="--c:${POWER_INFO[k][2]}">${POWER_INFO[k][0]} ${POWER_INFO[k][1]} <b>${until - state.time > 1e5 ? '∞' : Math.ceil(until - state.time)}</b></div>`;
      }
      if (p.psg) pw = '<div class="pw psg" style="--c:#1e5bd8">⚽ <b>PSG MODE</b></div>' + pw;
      if (p.dual) pw += '<div class="pw" style="--c:#ffd27a">🔫🔫 <b>DUAL WIELD</b></div>';
      if (p.alive && p.xrayUntil > state.time) pw += `<div class="pw" style="--c:#7cf">👁 X-ray <b>${Math.ceil(p.xrayUntil - state.time)}</b></div>`;
      if (p.alive && p.healUntil > state.time) pw += '<div class="pw" style="--c:#6f6">➕ <b>healing</b></div>';
      if (p.shield > 0) pw += `<div class="pw" style="--c:#5af">🛡 Shield <b>${Math.ceil(p.shield)}</b></div>`;
      set(v, 'powers', v.powers, pw);
      const next = STREAK_REWARDS.find(r => r.streak > (p.streak || 0));
      set(v, 'streak', v.streak, p.streak > 0 ? `Streak <b>${p.streak}</b>${next ? ` · next: ${next.label} @${next.streak}` : ''}` : (next ? `Next reward: ${next.label} @${next.streak} kills` : ''));
      // crosshair spread
      const moving = Math.hypot(p.vx || 0, p.vz || 0) > 1.5;
      const gap = 4 + (def.spread * (moving ? 1.4 : 1) * (p.onGround === false ? 1.6 : 1)) * 260;
      v.xhair.style.setProperty('--gap', gap.toFixed(1) + 'px');
      const zoomed = p.alive && p.zoom && def.zoom;
      v.xhair.style.display = !p.alive || p.zoom ? 'none' : '';
      v.adsdot.style.display = p.alive && p.zoom && !def.zoom ? 'block' : 'none';   // aiming down sights: exact aim point
      v.scopeK = Math.max(0, Math.min(1, (v.scopeK || 0) + (zoomed ? dt * 7 : -dt * 12)));
      const sk = Math.max(0, (v.scopeK - 0.45) / 0.55);
      v.scope.style.display = sk > 0 ? 'block' : 'none';
      v.scope.style.opacity = sk.toFixed(2);
      if (sk > 0) {   // Fortnite-style: lens punches in as you scope, live range finder + zoom level
        v.lens.style.transform = `translate(-50%, -50%) scale(${(1.12 - 0.12 * sk).toFixed(3)})`;
        v.rangeT = (v.rangeT || 0) - dt;
        if (v.rangeT <= 0 && state.world) {
          v.rangeT = 0.1;
          const cp = Math.cos(p.pitch), d = [-Math.sin(p.yaw) * cp, Math.sin(p.pitch), -Math.cos(p.yaw) * cp];
          const ey = p.y + (p.crouch ? 1.1 : 1.6);
          const h = state.world.raycast(p.x, ey, p.z, d[0], d[1], d[2], def.range || 400);
          set(v, 'scRange', v.scRange, h.hit ? `${Math.round(h.t)}<small>m</small>` : '---<small>m</small>');
          set(v, 'scZoom', v.scZoom, `${def.zoom}×`);
        }
      }
      v.el.classList.toggle('crouched', !!(p.alive && p.crouch));
      const dp = p.alive ? p.drop : null;
      set(v, 'dropbar', v.dropbar,
        dp === 'heli' ? `🚁 <b>IN THE HELICOPTER</b> · ramp opens in <b>${Math.max(0, (p.dropAt ?? state.time) - state.time).toFixed(1)}s</b>` :
        dp === 'exit' ? '<b class="go">GO! GO! GO!</b>' :
        dp === 'free' ? `🪂 SKYDIVING · <b>${Math.round(p.agl ?? 0)} m</b><br><span class="big">${touch ? 'Tap <b>JUMP</b>' : 'Press <kbd>SPACE</kbd>'} to pull your parachute</span>` :
        dp === 'chute' ? `⬇ ${Math.round(p.agl ?? 0)} m · steer with ${touch ? 'the stick' : 'WASD'} · you can shoot` : '');
      const rk = p.alive && p.ride ? p.ride.kind : null;
      const ico = rk ? INSERTIONS.find(i => i.id === rk).icon : '';
      const left = p.ride ? Math.max(0, (p.ride.until ?? state.time) - state.time) : 0;
      set(v, 'ridebar', v.ridebar, !rk ? '' : p.ride.phase === 'drive'
        ? `${ico} <b>YOU'RE DRIVING THE ${rk.toUpperCase()}</b> · <b>${Math.ceil(left)}s</b><br>${touch
          ? `stick: drive + steer · ${rk === 'boat' ? '<b>FIRE</b>: machine gun' : `<b>FIRE</b>: your gun · <b>${rk === 'tank' ? 'CANNON' : 'MG'}</b>: ${rk === 'tank' ? 'tank cannon' : 'mounted MG'}`} · <b>BAIL</b>: jump out · ram enemies!`
          : `<kbd>W</kbd><kbd>S</kbd> throttle · <kbd>A</kbd><kbd>D</kbd> steer · ${rk === 'boat' ? 'click: machine gun' : `click: your gun · <kbd>Space</kbd> ${rk === 'tank' ? 'cannon' : 'mounted MG'}`} · <kbd>F</kbd> bail out · ram enemies!`}`
        : `<span class="cinetitle">${ico} ${rk.toUpperCase()} INSERTION</span><br>rolling to the front · you take the wheel in ${Math.ceil(left)}s`);
      v.el.classList.toggle('cine', !!(p.alive && (p.drop === 'heli' || p.drop === 'exit' || (p.ride && p.ride.phase === 'auto'))));
      v.prot.classList.toggle('hidden', !(p.alive && p.protectUntil > state.time) || sk > 0);
      // death overlay (only after you've actually died: before your first spawn you're just "not alive yet")
      if (!p.alive && (p.deaths > 0 || p.killedBy)) {
        const killer = p.killedBy && state.players.get(p.killedBy);
        const t = Math.max(0, (p.respawnAt ?? state.time) - state.time);
        const pref = localStorage.getItem('fpsg1.ins') || 'heli';
        const picker = `<div class="insrow">${INSERTIONS.map((it, i) => `<div class="ins ${it.id === pref ? 'on' : ''}" data-ins="${it.id}">${touch ? '' : `<kbd>${i + 1}</kbd> `}${it.icon} ${it.label}<small>${it.desc}</small></div>`).join('')}</div>`;
        set(v, 'death', v.death, `<div class="big">ELIMINATED</div>${killer ? `<div>by <span style="color:${TEAMS[killer.team].css}">${esc(killer.name)}</span></div>` : ''}<div class="rs">${state.over ? '' : 'Redeploying in ' + t.toFixed(1)}</div>${state.over ? '' : picker}`);
        v.death.classList.remove('hidden');
      } else v.death.classList.add('hidden');
      const xrOn = !!(p.alive && p.xrayUntil > state.time), xrLeft = Math.max(0, (p.xrayCd || 0) - state.time);
      v.el.classList.toggle('xray', xrOn);
      v.mmT -= dt;
      if (v.mmT <= 0) { v.mmT = 1 / 20; this.drawMinimap(v, p, state); }
      // timers
      v.hitT = Math.max(0, v.hitT - dt); v.hitm.style.opacity = v.hitT > 0 ? 1 : 0;
      v.vigT = Math.max(0, v.vigT - dt);
      const low = p.alive ? Math.max(0, 1 - p.hp / p.maxHp / 0.4) * 0.6 : 0;
      v.vignette.style.opacity = Math.min(1, v.vigT * 1.6 + low);
      if (v.centerT > 0) { v.centerT -= dt; if (v.centerT <= 0) v.center.style.opacity = 0; }
    }
  }

  updateGlobal(state) {
    const n = state.nuke;
    if (n && !n.done && n.at > state.time) {
      this.nukebar.classList.remove('hidden');
      this.nukebar.style.setProperty('--c', TEAMS[n.team].css);
      this.nukebar.innerHTML = `☢ ${TEAMS[n.team].name.toUpperCase()} TEAM TACTICAL NUKE INCOMING <b>${Math.ceil(n.at - state.time)}</b>`;
    } else this.nukebar.classList.add('hidden');
  }

  // radial wheel (commands / emotes) driven by the controller's wheel state
  // Hotbar (bottom centre, 10 slots: keys 1-9, 0) + inventory panel (I / backpack slot): storage rows on top, the
  // hotbar row at the bottom. Slots are clickable/tappable (-> 'hotbar-pick': index, -1 = drop, -2 = inventory).
  drawHotbar(v, p, state) {
    if (!v.hbWired) {
      v.hbWired = true;
      const onPick = e => { const s = e.target.closest('[data-slot]'); if (!s) return; e.preventDefault(); e.stopPropagation(); dispatchEvent(new CustomEvent('hotbar-pick', { detail: +s.dataset.slot })); };
      v.hotbar.addEventListener('pointerdown', onPick); v.invgrid.addEventListener('pointerdown', onPick);
    }
    const hb = p._hb || {};
    const show = p.alive && p.weapons && !(p.ride && p.ride.phase === 'auto') && p.drop !== 'heli' && p.drop !== 'exit';
    if (!show) { set(v, 'hotbar', v.hotbar, ''); v.invgrid.classList.add('hidden'); return; }
    const items = arrange(hotbarItems(p), hb.order), now = state.time;
    const sel = hb.held ? items.findIndex(it => it && it.id === hb.held) : items.findIndex(it => it && it.k === 'w' && it.i === p.cur);
    const slot = (idx, big, key) => {
      const it = items[idx];
      if (!it) return `<div class="hb-slot empty">${key != null ? `<span class="hb-key">${key}</span>` : ''}</div>`;
      const st = itemStatus(p, it, now), inf = ITEM_INFO[it.id];
      return `<div class="hb-slot item ${idx === sel ? 'on' : ''} ${st.ready ? '' : 'cd'} ${it.k === 's' ? 'hb-sk' : ''} ${big && idx === hb.hov ? 'hov' : ''}" data-slot="${idx}">
        ${key != null ? `<span class="hb-key">${key}</span>` : ''}<span class="hb-ico">${inf.icon}</span><span class="hb-lbl">${inf.short}</span><span class="hb-n">${st.txt}</span></div>`;
    };
    const held = hb.held && ITEM_INFO[hb.held];
    const touch = document.body.classList.contains('touchmode');
    const hint = held && hb.held === 'med' && fullHealth(p) ? `<div class="hb-hint">${held.icon} <b>Medkit</b> in hand · <span class="full">you're at full health</span> · ${touch ? '<b>SWAP</b>' : '<kbd>Q</kbd>'} back to your gun</div>`
      : held ? `<div class="hb-hint">${held.icon} <b>${itemName(hb.held)}</b> in hand · ${touch ? `tap <b>${held.cta}</b>` : '<kbd>F</kbd>'} to ${held.verb} · ${touch ? '<b>SWAP</b>' : '<kbd>Q</kbd>'} back to your gun</div>` : '';
    const stored = items.slice(HOTBAR).filter(Boolean).length;
    let row = '';
    for (let k = 0; k < HOTBAR; k++) row += slot(k, false, (k + 1) % 10);
    row += `<div class="hb-slot hb-bag ${stored ? 'has' : ''}" data-slot="-2" title="Inventory (I)"><span class="hb-key">I</span><span class="hb-ico">🎒</span><span class="hb-lbl">${stored ? '+' + stored : 'BAG'}</span></div>`;
    row += '<div class="hb-slot hb-drop" data-slot="-1" title="Drop the item in hand (Z)"><span class="hb-key">Z</span><span class="hb-ico">🗑</span><span class="hb-lbl">DROP</span></div>';
    set(v, 'hotbar', v.hotbar, hint + `<div class="hb-row">${row}</div>`);
    v.invgrid.classList.toggle('hidden', !hb.inv);
    if (hb.inv) {
      const L = invLayout(items.length), hovIt = items[hb.hov];
      const cells = L.cells.map((idx, c) => (c === L.cells.length - HOTBAR ? '<div class="inv-sep"></div>' : '') + slot(idx, true, c >= L.cells.length - HOTBAR ? (c - (L.cells.length - HOTBAR) + 1) % 10 : null)).join('');
      const info = hovIt ? `<b>${ITEM_INFO[hovIt.id].icon} ${itemName(hovIt.id)}</b> · ${ITEM_INFO[hovIt.id].desc}${hb.hov >= HOTBAR ? ` · <i>${touch ? 'tap' : 'click'}: swap into your selected hotbar slot</i>` : ` · <i>${touch ? 'tap' : 'click'}: hold it</i>`}` : '<span class="fine">hover an item</span>';
      set(v, 'invgrid', v.invgrid, `<div class="inv-title">INVENTORY <small>${touch ? 'tap an item to hold it · 🗑 drop · 🎒 close' : 'move the mouse, click to take · <kbd>Z</kbd> drop · <kbd>I</kbd> close'}</small></div>
        <div class="inv-cells" style="grid-template-columns: repeat(${INV_COLS}, ${INV_CELL - 6}px)">${cells}</div><div class="inv-info">${info}</div>`);
    }
  }

  drawWheel(i, wheel) {
    const v = this.views[i];
    if (!v) return;
    if (!wheel) { if (v.wheelKey) { v.wheel.classList.add('hidden'); v.wheelKey = null; } return; }
    const items = wheel.kind === 'cmd' ? COMMANDS : EMOTES;
    const key = wheel.kind + ':' + wheel.sel;
    if (key === v.wheelKey) return;
    v.wheelKey = key;
    v.wheel.classList.remove('hidden');
    v.wheel.innerHTML = `<div class="wtitle">${wheel.kind === 'cmd' ? 'TEAM COMMANDS' : 'EMOTES'}<small>move mouse · release</small></div>` + items.map((it, k) => {
      const a = k * Math.PI / 4;
      return `<div class="witem ${k === wheel.sel ? 'on' : ''}" style="left:${50 + Math.sin(a) * 38}%;top:${50 - Math.cos(a) * 38}%"><span>${it.icon}</span>${esc(it.label)}<i>${k + 1}</i></div>`;
    }).join('');
  }

  addComms(state, ev) {
    const p = state.players.get(ev.id);
    const def = COMMANDS.find(c => c.id === ev.c);
    if (!p || !def) return;
    const el = document.createElement('div'); el.className = 'cm';
    el.innerHTML = `<span style="color:${TEAMS[p.team].css}">${esc(p.name)}</span>: ${def.icon} ${esc(def.label)}`;
    this.comms.prepend(el);
    while (this.comms.children.length > 5) this.comms.lastChild.remove();
    setTimeout(() => el.classList.add('fade'), 6000); setTimeout(() => el.remove(), 7000);
    this.pings.push({ x: ev.x, z: ev.z, team: ev.team, icon: def.icon, until: performance.now() + 6000 });
  }

  showScoreboard(state, show, title = '') {
    this.scoreboard.classList.toggle('hidden', !show);
    if (!show) return;
    const meP = this.views[0] && state.players.get(this.views[0].pid);
    this.scoreboard.innerHTML = scoreboardHTML(state, title, meP ? meP.team : -1);
  }
}

function set(v, key, el, html) {
  if (v.last[key] !== html) { el.innerHTML = html; v.last[key] = html; }
}

export function scoreboardHTML(state, title = '', myTeam = -1) {
  const players = [...state.players.values()];
  let html = title ? `<h2>${title}</h2>` : '';
  if (state.ffa) {   // one ranked table
    const rows = players.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    return html + `<div class="sb-teams"><div class="sb-team ffa" style="--c:#ff6a3d"><div class="sb-head"><span>Free-for-all</span><b>${state.killTarget ? 'first to ' + state.killTarget : ''}</b></div>
      <table><tr><th>#</th><th>Player</th><th>K</th><th>D</th><th>K/D</th><th>Best streak</th></tr>
      ${rows.map((p, i) => `<tr class="${p.isBot ? 'bot' : 'human'} ${p.team === myTeam ? 'me' : ''}"><td>${i + 1}${state.over && state.winner === p.team ? ' 🏆' : ''}</td><td style="color:${TEAMS[p.team].css}">${esc(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${(p.deaths ? p.kills / p.deaths : p.kills).toFixed(2)}</td><td>${p.bestStreak ?? p.best ?? 0}</td></tr>`).join('')}
      </table></div></div>`;
  }
  html += '<div class="sb-teams">';
  const order = state.teamScores.map((s, t) => t).sort((a, b) => state.teamScores[b] - state.teamScores[a]);
  for (const t of order) {
    const rows = players.filter(p => p.team === t).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    html += `<div class="sb-team ${t === myTeam ? 'mine' : ''}" style="--c:${TEAMS[t].css}"><div class="sb-head"><span>${t === myTeam ? '<b class="you">YOU</b> ' : ''}${TEAMS[t].name}${state.over && state.winner === t ? ' 🏆' : ''}</span><b>${state.teamScores[t]}</b></div>
      <table><tr><th>Player</th><th>K</th><th>D</th><th>K/D</th><th>Best streak</th></tr>
      ${rows.map(p => `<tr class="${p.isBot ? 'bot' : 'human'}"><td>${esc(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${(p.deaths ? p.kills / p.deaths : p.kills).toFixed(2)}</td><td>${p.bestStreak ?? p.best ?? 0}</td></tr>`).join('')}
      </table></div>`;
  }
  return html + '</div>';
}
