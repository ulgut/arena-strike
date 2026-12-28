// Online UI + lobby. Vanilla WebRTC with copy/paste codes; the host relays everything (star topology).
import { createJoinCode, acceptJoinCode, netSettings, saveNetSettings } from './transport.js';
import { HostSession } from './host.js';
import { ClientSession } from './client.js';
import { TEAMS } from '../sim/constants.js';
import { MAP_BY_ID } from '../sim/maps.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ROUTE = { host: 'same network', srflx: 'direct', prflx: 'direct', relay: 'TURN relay' };

async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  if (btn) { const o = btn.textContent; btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = o; }, 1500); }
}

export class Online {
  constructor(app) {
    this.app = app;
    this.role = null;          // 'host' | 'client'
    this.lobby = new Map();    // host: id -> { id, name, team, link, route }
    this.nextId = 1;
    this.session = null;
    $('#btn-host').onclick = () => this.host();
    $('#btn-make-join').onclick = () => this.makeJoinCode();
    $('#btn-join').onclick = () => this.finishJoin();
    $('#copy-join').onclick = e => copyText($('#join-code-out').value, e.target);
    $('#lobby-leave').onclick = () => this.leave();
    $('#lobby-start').onclick = () => this.startHostedMatch();
    $('#lobby-settings-btn').onclick = () => app.openSetup('host');
    this.setupInvite($('#lobby-invite'));
    this.setupInvite($('#ctp-invite'));
    this.setupNetSettings();
  }

  status(msg, where = '#online-status') { const el = $(where); if (el) el.textContent = msg; }

  // ------------------------------------------------------------ settings (STUN / TURN)
  setupNetSettings() {
    const s = netSettings();
    $('#net-stun').checked = s.stun;
    $('#net-turn-urls').value = s.turnUrls; $('#net-turn-user').value = s.turnUser; $('#net-turn-pass').value = s.turnPass;
    $('#net-force-relay').checked = s.forceRelay;
    const save = () => saveNetSettings({ stun: $('#net-stun').checked, turnUrls: $('#net-turn-urls').value.trim(), turnUser: $('#net-turn-user').value, turnPass: $('#net-turn-pass').value, forceRelay: $('#net-force-relay').checked });
    for (const id of ['#net-stun', '#net-turn-urls', '#net-turn-user', '#net-turn-pass', '#net-force-relay']) $(id).onchange = save;
  }

  // ------------------------------------------------------------ host
  host() {
    this.role = 'host';
    this.lobby.clear();
    this.lobby.set('h', { id: 'h', name: this.app.names().p1, team: 0, link: null, route: 'host' });
    this.app.cfg.mode = 'host';
    this.renderLobby();
    this.app.showScreen('lobby');
  }

  // the invite widget: paste JOIN code -> produce REPLY code
  setupInvite(root) {
    if (!root) return;
    root.innerHTML = `
      <div class="steps">
        <div><b>1.</b> Your friend clicks <i>Online → Join → Create my join code</i> and sends it to you.</div>
        <textarea class="inv-in" placeholder="Paste your friend's JOIN code here"></textarea>
        <button class="inv-accept primary">Create reply code</button>
        <div class="inv-out hidden"><b>2.</b> Send this REPLY code back to your friend:
          <textarea class="inv-reply" readonly></textarea><button class="inv-copy">Copy reply code</button></div>
        <p class="inv-status status"></p>
      </div>`;
    const q = s => root.querySelector(s);
    q('.inv-copy').onclick = e => copyText(q('.inv-reply').value, e.target);
    q('.inv-accept').onclick = async () => {
      const code = q('.inv-in').value.trim();
      if (!code) return;
      q('.inv-status').textContent = 'Preparing reply…';
      try {
        const acc = await acceptJoinCode(code);
        q('.inv-reply').value = acc.code;
        q('.inv-out').classList.remove('hidden');
        q('.inv-in').value = '';
        q('.inv-status').textContent = `Waiting for ${acc.name || 'your friend'} to paste the reply code…`;
        acc.link.then(link => {
          q('.inv-status').textContent = `${acc.name || 'Player'} connected!`;
          q('.inv-out').classList.add('hidden');
          this.onHostLink(link);
        }).catch(() => { q('.inv-status').textContent = `${acc.name || 'Player'} did not connect (code expired). Ask them for a new join code.`; });
      } catch (e) { q('.inv-status').textContent = e.message; }
    };
  }

  onHostLink(link) {
    const id = 'c' + (this.nextId++);
    link.meta.id = id;
    link.onmessage = (m) => this.onHostMessage(link, m);
    link.onclose = () => this.onHostClose(link);
    link.routeType().then(rt => { const m = this.lobby.get(id); if (m) { m.route = rt; this.renderLobby(); } });
  }

  onHostMessage(link, m) {
    const id = link.meta.id;
    if (m.t === 'ping') { link.send({ t: 'pong', c: m.c }); return; }
    if (m.t === 'hello') {
      const name = String(m.name || 'Player').slice(0, 16);
      const teams = this.app.cfg.teams;
      // auto-balance new arrivals
      const counts = new Array(teams).fill(0);
      for (const p of this.lobby.values()) counts[Math.min(p.team, teams - 1)]++;
      const team = counts.indexOf(Math.min(...counts));
      this.lobby.set(id, { id, name, team, link, route: this.lobby.get(id)?.route || '?' });
      link.send({ t: 'welcome', id });
      if (this.session) this.session.addRemote(id, name, team, link);
      this.broadcastLobby();
      return;
    }
    if (m.t === 'team') {
      const p = this.lobby.get(id);
      if (p && !this.session) { p.team = Math.max(0, Math.min(this.app.cfg.teams - 1, m.team | 0)); this.broadcastLobby(); }
      return;
    }
    if (this.session) this.session.onMessage(id, m);
  }

  onHostClose(link) {
    const id = link.meta.id;
    this.lobby.delete(id);
    if (this.session) this.session.removeRemote(id);
    this.broadcastLobby();
  }

  lobbyMsg() {
    const c = this.app.cfg;
    return { t: 'lobby', players: [...this.lobby.values()].map(p => ({ id: p.id, name: p.name, team: p.team, host: p.id === 'h' })),
      cfg: { mapId: c.mapId, teams: c.teams, teamSize: c.teamSize, diff: c.diff, target: c.target } };
  }
  broadcastLobby() {
    const msg = this.lobbyMsg();
    for (const p of this.lobby.values()) if (p.link) p.link.send(msg);
    this.renderLobby();
  }

  startHostedMatch() {
    if (this.role !== 'host') return;
    const me = this.lobby.get('h'); me.name = this.app.names().p1;
    this.session = new HostSession(this.app, this, { ...this.app.cfg }, this.lobby);
    this.app.startSession(this.session);
  }

  returnToLobby() {
    this.session = null;
    this.app.endSession('lobby');
    this.broadcastLobby();
  }

  // ------------------------------------------------------------ join
  async makeJoinCode() {
    this.cancelJoin();
    this.status('Creating join code…');
    $('#btn-make-join').disabled = true;
    try {
      this.pending = await createJoinCode(this.app.names().p1);
      $('#join-code-out').value = this.pending.code;
      $('#join-step2').classList.remove('hidden');
      this.status('Send this JOIN code to the host, then paste their REPLY code below.');
    } catch (e) { this.status('Could not create a code: ' + e.message); }
    $('#btn-make-join').disabled = false;
  }
  cancelJoin() { if (this.pending) { this.pending.cancel(); this.pending = null; } }

  async finishJoin() {
    if (!this.pending) { this.status('Create a join code first.'); return; }
    const reply = $('#join-reply-in').value.trim();
    if (!reply) { this.status('Paste the reply code from the host.'); return; }
    this.status('Connecting…');
    try {
      const link = await this.pending.finish(reply);
      this.pending = null;
      this.role = 'client';
      this.link = link;
      link.onmessage = m => this.onClientMessage(m);
      link.onclose = () => this.onClientClose();
      link.send({ t: 'hello', name: this.app.names().p1 });
      $('#join-reply-in').value = '';
      $('#join-step2').classList.add('hidden');
      $('#join-code-out').value = '';
      this.status('');
    } catch (e) { this.status(e.message); }
  }

  onClientMessage(m) {
    switch (m.t) {
      case 'welcome': this.myId = m.id; break;
      case 'lobby':
        this.clientLobby = m;
        Object.assign(this.app.cfg, m.cfg);
        this.renderLobby();
        if (!this.session) this.app.showScreen('lobby');
        break;
      case 'start':
        this.session = new ClientSession(this.app, this, this.link, m);
        this.app.startSession(this.session);
        break;
      case 'lobbyback':
        this.session = null;
        this.app.endSession('lobby');
        this.renderLobby();
        break;
      default:
        if (this.session) this.session.onMessage(m);
    }
  }

  onClientClose() {
    if (this.role !== 'client') return;
    this.role = null; this.session = null;
    this.app.endSession('online');
    this.status('Disconnected from the host.');
  }

  // ------------------------------------------------------------ shared
  leave() {
    if (this.role === 'host') {
      for (const p of this.lobby.values()) if (p.link) { p.link.send({ t: 'bye' }); setTimeout(() => p.link.close(), 200); }
      this.lobby.clear();
    } else if (this.role === 'client' && this.link) {
      const l = this.link; this.role = null; l.close();
    }
    this.role = null; this.session = null; this.link = null;
    this.app.endSession('online');
  }

  renderLobby() {
    const isHost = this.role === 'host';
    const lobby = isHost ? this.lobbyMsg() : this.clientLobby;
    if (!lobby) { $('#lobby-teams').innerHTML = '<p class="fine">Waiting for the host…</p>'; return; }
    const c = lobby.cfg;
    const myId = isHost ? 'h' : this.myId;
    $('#lobby-title').textContent = isHost ? 'Your lobby (you are the host)' : 'Lobby';
    $('#lobby-sub').innerHTML = `Map <b>${esc(MAP_BY_ID[c.mapId].name)}</b> · ${c.teams} teams · ${c.teamSize} per team (bots fill) · bots ${esc(c.diff)} · first to ${c.target}`;
    let html = '';
    for (let t = 0; t < c.teams; t++) {
      const members = lobby.players.filter(p => Math.min(p.team, c.teams - 1) === t);
      const mine = members.some(p => p.id === myId);
      html += `<div class="lobby-team" style="--c:${TEAMS[t].css}"><h4>${TEAMS[t].name} <button data-team="${t}" ${mine ? 'disabled' : ''}>${mine ? 'Your team' : 'Join'}</button></h4>
        ${members.map(p => {
          const lp = isHost ? this.lobby.get(p.id) : null;
          const route = lp && lp.link ? ` <small class="fine">(${ROUTE[lp.route] || 'connecting'})</small>` : '';
          return `<div>${p.host ? '👑 ' : ''}${esc(p.name)}${p.id === myId ? ' (you)' : ''}${route}</div>`;
        }).join('')}
        <div class="fine">${Math.max(0, c.teamSize - members.length)} bot(s)</div></div>`;
    }
    $('#lobby-teams').innerHTML = html;
    $('#lobby-teams').onclick = e => {
      const b = e.target.closest('[data-team]'); if (!b) return;
      const t = +b.dataset.team;
      if (isHost) { this.lobby.get('h').team = t; this.broadcastLobby(); }
      else this.link.send({ t: 'team', team: t });
    };
    $('#lobby-start').classList.toggle('hidden', !isHost);
    $('#lobby-settings-btn').classList.toggle('hidden', !isHost);
    $('#lobby-invite-box').classList.toggle('hidden', !isHost);
    $('#lobby-status').textContent = isHost ? `${this.lobby.size - 1} player(s) connected. Invite more below, then start.` : 'Waiting for the host to start the match…';
  }
}
