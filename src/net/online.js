// Online UI + lobby. Vanilla WebRTC with copy/paste codes; the host relays everything (star topology).
import { createInvite, acceptInvite, applyReply, decodeCode, netSettings, saveNetSettings, netlog, netlogListeners, nlog } from './transport.js';
import { HostSession } from './host.js';
import { ClientSession } from './client.js';
import { TEAMS } from '../sim/constants.js';
import { MAP_BY_ID, MAP_SIZES } from '../sim/maps.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ROUTE = { host: 'same network', srflx: 'direct', prflx: 'direct' };

async function shareLink(url, text, btn) {
  if (navigator.share) {
    try { await navigator.share({ title: 'Arena Strike', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  copyText(url, btn);
}

function alertBanner(text) {
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = text;
  document.body.appendChild(el); setTimeout(() => el.remove(), 5000);
}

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
    $('#btn-join').onclick = () => this.joinInvite($('#join-invite-in').value.trim());
    $('#copy-join').onclick = e => copyText($('#join-code-out').value, e.target);
    $('#share-join').onclick = e => shareLink($('#join-code-out').value, 'Arena Strike: here is my reply — click it to let me into your game:', e.target);
    if (!navigator.share) $('#share-join').textContent = 'Copy link';
    $('#lobby-leave').onclick = () => this.leave();
    $('#lobby-start').onclick = () => this.startHostedMatch();
    $('#lobby-settings-btn').onclick = () => app.openSetup('host');
    this.setupInvite($('#lobby-invite'));
    this.setupInvite($('#ctp-invite'));
    this.setupNetSettings();
    // live connection debug log (Online + Lobby screens)
    const render = () => { for (const el of document.querySelectorAll('.netlog pre')) { el.textContent = netlog.join('\n'); el.scrollTop = el.scrollHeight; } };
    netlogListeners.add(render); render();
    for (const b of document.querySelectorAll('.netlog-copy')) b.onclick = e => copyText(netlog.join('\n'), e.target);
    // Links clicked in another tab are delivered to whichever open tab can use them.
    this.bc = 'BroadcastChannel' in window ? new BroadcastChannel('arenastrike') : null;
    if (this.bc) this.bc.onmessage = e => this.onBroadcast(e.data);
    setTimeout(() => this.handleHash(), 0);
    addEventListener('hashchange', () => this.handleHash());
  }

  onBroadcast(m) {
    if (!m || m.t !== 'code') return;
    let kind; try { kind = decodeCode(m.code).kind; } catch { return; }
    if (kind === 'reply' && this.role === 'host') { this.bc.postMessage({ t: 'ack', id: m.id }); this.hostApplyReply(m.code); }
  }

  async handleHash() {
    const m = /#(j|r|join|reply)=([A-Za-z0-9_-]+)/.exec(location.hash);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    const code = m[2];
    if (m[1][0] === 'j') {                       // an INVITE: join from this tab
      if (this.role === 'host') { this.app.showScreen('lobby'); this.status('That is your own invite link — send it to a friend.', '#lobby-status'); return; }
      this.app.showScreen('online'); $('#join-invite-in').value = code; this.joinInvite(code); return;
    }
    // a REPLY: hand it to the host tab that created the invite
    if (this.role === 'host') { this.hostApplyReply(code); return; }
    if (this.bc) {
      const id = Math.random().toString(36).slice(2);
      const acked = await new Promise(res => {
        const h = e => { if (e.data && e.data.t === 'ack' && e.data.id === id) { this.bc.removeEventListener('message', h); res(true); } };
        this.bc.addEventListener('message', h);
        this.bc.postMessage({ t: 'code', id, code });
        setTimeout(() => { this.bc.removeEventListener('message', h); res(false); }, 700);
      });
      if (acked) { this.app.showScreen('online'); this.status('✓ Sent to your Arena Strike lobby tab. Switch back to it — you can close this one.'); return; }
    }
    this.app.showScreen('online');
    this.status('This is a reply link. Open it in the browser where you host the lobby (or paste it into “Add player”).');
  }

  // host: apply a reply in whichever invite widget is visible (lobby, or the in-match menu)
  hostApplyReply(code) {
    if (this.session && this.session.isHost) { this.app.showPauseOverlay(); $('#ctp-invite-box').open = true; $('#ctp-invite')._reply(code); }
    else { this.app.showScreen('lobby'); $('#lobby-invite')._reply(code); }
  }

  status(msg, where = '#online-status') { const el = $(where); if (el) el.textContent = msg; }

  // ------------------------------------------------------------ settings (STUN)
  setupNetSettings() {
    const s = netSettings();
    $('#net-stun').checked = s.stun;
    $('#net-stun').onchange = () => saveNetSettings({ stun: $('#net-stun').checked });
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

  // the invite widget: create an INVITE link per friend; apply their REPLY link
  setupInvite(root) {
    if (!root) return;
    root.innerHTML = `
      <div class="steps">
        <div><b>1.</b> <button class="inv-create primary">Create invite link</button> <span class="fine">— one per friend</span></div>
        <div class="inv-out hidden">Send this invite to your friend (they just open it):
          <input class="inv-link" readonly><div class="row tight"><button class="inv-share primary">Share invite</button><button class="inv-copy">Copy</button></div></div>
        <div><b>2.</b> Your friend sends back a <b>reply link</b> — <b>just click it</b> (it opens right here). <span class="fine">Or paste it:</span></div>
        <div class="row tight"><input class="inv-in" placeholder="reply link or code"><button class="inv-accept">Add player</button></div>
        <p class="inv-status status"></p>
      </div>`;
    const q = s => root.querySelector(s);
    q('.inv-copy').onclick = e => copyText(q('.inv-link').value, e.target);
    q('.inv-share').onclick = e => shareLink(q('.inv-link').value, 'Join my Arena Strike game — open this, then send me back the reply link it gives you:', e.target);
    if (!navigator.share) q('.inv-share').textContent = 'Copy invite';
    q('.inv-create').onclick = async () => {
      q('.inv-status').textContent = 'Creating invite…';
      try {
        const inv = await createInvite();
        q('.inv-link').value = inv.link; q('.inv-out').classList.remove('hidden');
        q('.inv-status').textContent = 'Waiting for your friend’s reply link… (keep this tab open)';
      } catch (e) { q('.inv-status').textContent = 'Could not create an invite: ' + e.message; }
    };
    root._reply = async (code) => {
      if (!code) return;
      q('.inv-status').textContent = 'Connecting…';
      try {
        const link = await applyReply(code);
        q('.inv-in').value = '';
        q('.inv-status').textContent = 'Player connected!';
        this.onHostLink(link);
      } catch (e) { q('.inv-status').textContent = e.message; }
    };
    q('.inv-accept').onclick = () => root._reply(q('.inv-in').value.trim());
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
    const who = this.lobby.get(id);
    nlog(`host: player ${who ? '“' + who.name + '”' : id} disconnected`);
    if (who && this.session) for (const lid of this.session.localIds) this.app.hud.message(lid, `<small>${esc(who.name)} disconnected</small>`, 3);
    this.lobby.delete(id);
    if (this.session) this.session.removeRemote(id);
    this.broadcastLobby();
  }

  lobbyMsg() {
    const c = this.app.cfg;
    return { t: 'lobby', players: [...this.lobby.values()].map(p => ({ id: p.id, name: p.name, team: p.team, host: p.id === 'h' })),
      cfg: { mapId: c.mapId, teams: c.teams, teamSize: c.teamSize, diff: c.diff, target: c.target, time: c.time, ffa: c.ffa, ffaSize: c.ffaSize, mapSize: c.mapSize } };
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

  // ------------------------------------------------------------ join (friend)
  async joinInvite(code) {
    if (!code) { this.status('Open the invite link your host sent you, or paste it here.'); return; }
    this.status('Preparing your reply link…');
    $('#btn-join').disabled = true;
    try {
      const acc = await acceptInvite(code);
      $('#join-code-out').value = acc.link;
      $('#join-step2').classList.remove('hidden');
      this.status('Send this reply link back to the host and keep this tab open — you’ll join as soon as they click it.');
      const link = await acc.conn;
      this.role = 'client';
      this.link = link;
      link.onmessage = m => this.onClientMessage(m);
      link.onclose = () => this.onClientClose();
      link.send({ t: 'hello', name: this.app.names().p1 });
      $('#join-step2').classList.add('hidden'); $('#join-code-out').value = ''; $('#join-invite-in').value = '';
      this.status('Connected! Waiting for the lobby…');
    } catch (e) { this.status(e.message === 'timeout' ? 'The host didn’t add you in time — ask for a new invite.' : e.message); }
    $('#btn-join').disabled = false;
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
    nlog(this.hostLeaving ? 'friend: the host ended the game' : 'friend: connection to the host was lost (host disconnected)');
    if (this.role !== 'client') return;
    this.role = null; this.session = null;
    this.app.endSession('online');
    this.status('⚠ Host disconnected — the match ended.');
    alertBanner('Host disconnected');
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
    $('#lobby-sub').innerHTML = `Map <b>${esc(MAP_BY_ID[c.mapId].name)}</b> (${MAP_SIZES[c.mapSize] || MAP_SIZES.large} m, new layout) · ${c.ffa ? `free-for-all · ${c.ffaSize} players (bots fill)` : `${c.teams} teams · ${c.teamSize} per team (bots fill)`} · bots ${esc(c.diff)} · ${c.target ? 'first to ' + c.target : 'no kill limit'} · ${c.time ? c.time + ' min' : 'no time limit'}`;
    let html = '';
    if (c.ffa) html = `<div class="lobby-team" style="--c:#ff6a3d"><h4>Free-for-all</h4>${lobby.players.map(p => `<div>${p.host ? '👑 ' : ''}${esc(p.name)}${p.id === myId ? ' (you)' : ''}</div>`).join('')}<div class="fine">${Math.max(0, (c.ffaSize || 8) - lobby.players.length)} bot(s)</div></div>`;
    for (let t = 0; t < (c.ffa ? 0 : c.teams); t++) {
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
