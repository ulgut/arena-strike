// DOM heads-up display: per-viewport crosshair/health/ammo/powerups + shared score bar, killfeed, scoreboard.
import { TEAMS, STREAK_REWARDS } from '../sim/constants.js';
import { WEAPONS } from '../sim/weapons.js';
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
      <div id="netinfo"></div>`;
    this.scorebar = root.querySelector('#scorebar');
    this.killfeed = root.querySelector('#killfeed');
    this.viewsEl = root.querySelector('#views');
    this.scoreboard = root.querySelector('#scoreboard');
    this.netinfo = root.querySelector('#netinfo');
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
        <div class="vignette"></div><div class="scope"></div>
        <div class="dmgind"></div>
        <div class="xhair"><i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><b></b></div>
        <div class="hitm">✕</div>
        <div class="tag">${esc(labels[i] || '')}</div>
        <div class="powers"></div>
        <div class="streak"></div>
        <div class="center"></div>
        <div class="death hidden"></div>
        <div class="bottom-left"><div class="hpnum"></div><div class="bars"><div class="hpbar"><i></i></div><div class="shbar"><i></i></div></div></div>
        <div class="bottom-right"><div class="wname"></div><div class="ammo"></div><div class="slots"></div></div>
        <div class="prot hidden">SPAWN PROTECTED</div>`;
      this.viewsEl.appendChild(el);
      const q = s => el.querySelector(s);
      return {
        pid, el, xhair: q('.xhair'), hitm: q('.hitm'), hp: q('.hpnum'), hpbar: q('.hpbar i'), shbar: q('.shbar i'), shwrap: q('.shbar'),
        wname: q('.wname'), ammo: q('.ammo'), slots: q('.slots'), powers: q('.powers'), streak: q('.streak'), center: q('.center'),
        death: q('.death'), vignette: q('.vignette'), scope: q('.scope'), dmgind: q('.dmgind'), prot: q('.prot'),
        hitT: 0, centerT: 0, vigT: 0, last: {},
      };
    });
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
    const wname = WEAPONS[ev.w] ? WEAPONS[ev.w].name : '';
    const html = k && k !== vv ? `${name(k)} <span class="w">[${esc(wname)}${ev.h ? ' ◎' : ''}]</span> ${name(vv)}` : `${name(vv)} <span class="w">[fell]</span>`;
    const el = document.createElement('div'); el.className = 'kf'; el.innerHTML = html;
    this.killfeed.prepend(el);
    while (this.killfeed.children.length > 6) this.killfeed.lastChild.remove();
    setTimeout(() => el.classList.add('fade'), 5000);
    setTimeout(() => el.remove(), 6000);
  }

  update(state, dt) {
    // score bar
    const sc = state.teamScores;
    const html = sc.map((s, t) => `<div class="team" style="--c:${TEAMS[t].css}"><span class="tn">${TEAMS[t].name}</span><span class="ts">${s}</span><div class="tp"><i style="width:${Math.min(100, s / state.killTarget * 100)}%"></i></div></div>`).join('') +
      `<div class="target">First to ${state.killTarget}</div>`;
    if (html !== this._sb) { this.scorebar.innerHTML = html; this._sb = html; }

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
      set(v, 'ammo', v.ammo, reloading ? '<span class="rl">RELOADING</span>' : ws ? `${rapid ? '∞' : ws.mag}<small>/${def.mag}</small>` : '');
      const slots = p.weapons ? p.weapons.map((x, i) => `<span class="${i === p.cur ? 'on' : ''}">${i + 1} ${WEAPONS[x.id].name}</span>`).join('') : '';
      set(v, 'slots', v.slots, slots);
      // powerups
      let pw = '';
      for (const k of ['speed', 'damage', 'rapid']) {
        const until = p.power && p.power[k];
        if (until > state.time) pw += `<div class="pw" style="--c:${POWER_INFO[k][2]}">${POWER_INFO[k][0]} ${POWER_INFO[k][1]} <b>${Math.ceil(until - state.time)}</b></div>`;
      }
      if (p.shield > 0) pw += `<div class="pw" style="--c:#5af">🛡 Shield <b>${Math.ceil(p.shield)}</b></div>`;
      set(v, 'powers', v.powers, pw);
      const next = STREAK_REWARDS.find(r => r.streak > (p.streak || 0));
      set(v, 'streak', v.streak, p.streak > 0 ? `Streak <b>${p.streak}</b>${next ? ` · next: ${next.label} @${next.streak}` : ''}` : (next ? `Next reward: ${next.label} @${next.streak} kills` : ''));
      // crosshair spread
      const moving = Math.hypot(p.vx || 0, p.vz || 0) > 1.5;
      const gap = 4 + (def.spread * (moving ? 1.4 : 1) * (p.onGround === false ? 1.6 : 1)) * 260;
      v.xhair.style.setProperty('--gap', gap.toFixed(1) + 'px');
      const zoomed = p.alive && p.zoom && def.zoom;
      v.xhair.style.display = zoomed || !p.alive ? 'none' : '';
      v.scope.style.display = zoomed ? 'block' : 'none';
      v.prot.classList.toggle('hidden', !(p.alive && p.protectUntil > state.time));
      // death overlay
      if (!p.alive) {
        const killer = p.killedBy && state.players.get(p.killedBy);
        const t = Math.max(0, (p.respawnAt ?? state.time) - state.time);
        set(v, 'death', v.death, `<div class="big">ELIMINATED</div>${killer ? `<div>by <span style="color:${TEAMS[killer.team].css}">${esc(killer.name)}</span></div>` : ''}<div class="rs">${state.over ? '' : 'Respawning in ' + t.toFixed(1)}</div>`);
        v.death.classList.remove('hidden');
      } else v.death.classList.add('hidden');
      // timers
      v.hitT = Math.max(0, v.hitT - dt); v.hitm.style.opacity = v.hitT > 0 ? 1 : 0;
      v.vigT = Math.max(0, v.vigT - dt);
      const low = p.alive ? Math.max(0, 1 - p.hp / p.maxHp / 0.4) * 0.6 : 0;
      v.vignette.style.opacity = Math.min(1, v.vigT * 1.6 + low);
      if (v.centerT > 0) { v.centerT -= dt; if (v.centerT <= 0) v.center.style.opacity = 0; }
    }
  }

  showScoreboard(state, show, title = '') {
    this.scoreboard.classList.toggle('hidden', !show);
    if (!show) return;
    this.scoreboard.innerHTML = scoreboardHTML(state, title);
  }
}

function set(v, key, el, html) {
  if (v.last[key] !== html) { el.innerHTML = html; v.last[key] = html; }
}

export function scoreboardHTML(state, title = '') {
  const players = [...state.players.values()];
  let html = title ? `<h2>${title}</h2>` : '';
  html += '<div class="sb-teams">';
  const order = state.teamScores.map((s, t) => t).sort((a, b) => state.teamScores[b] - state.teamScores[a]);
  for (const t of order) {
    const rows = players.filter(p => p.team === t).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    html += `<div class="sb-team" style="--c:${TEAMS[t].css}"><div class="sb-head"><span>${TEAMS[t].name}${state.over && state.winner === t ? ' 🏆' : ''}</span><b>${state.teamScores[t]}</b></div>
      <table><tr><th>Player</th><th>K</th><th>D</th><th>K/D</th><th>Best streak</th></tr>
      ${rows.map(p => `<tr class="${p.isBot ? 'bot' : 'human'}"><td>${esc(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${(p.deaths ? p.kills / p.deaths : p.kills).toFixed(2)}</td><td>${p.bestStreak ?? p.best ?? 0}</td></tr>`).join('')}
      </table></div>`;
  }
  return html + '</div>';
}
