// Vanilla WebRTC transport — no libraries, no signaling servers.
//
// Every connection ("Link") is a raw RTCPeerConnection with two pre-negotiated data channels:
//   reliable   (id 0, ordered)                  -> lobby, events, fire commands
//   unreliable (id 1, unordered, no retransmit) -> movement state + snapshots (latest wins)
//
// Signaling is manual: the joiner creates a JOIN code (WebRTC offer), sends it to the host any way
// they like (text, chat, read it out), the host pastes it and gets a REPLY code (answer) to send back.
// Codes are compressed (deflate) + base64url so they stay short.
//
// Topology: star. The host's browser runs the match and relays all game state between players.
//
// ICE: optional public STUN (lets peers on different networks discover their public address; it never
// sees game traffic) + optional TURN relay if you configure your own. With both off, LAN only.

const STUN_DEFAULT = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

export function netSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem('fpsg1.net') || '{}'); } catch { /* ignore */ }
  return { stun: s.stun !== false, turnUrls: s.turnUrls || '', turnUser: s.turnUser || '', turnPass: s.turnPass || '', forceRelay: !!s.forceRelay };
}
export function saveNetSettings(s) { localStorage.setItem('fpsg1.net', JSON.stringify(s)); }

function rtcConfig() {
  const s = netSettings();
  const iceServers = [];
  if (s.stun) iceServers.push({ urls: STUN_DEFAULT });
  if (s.turnUrls) iceServers.push({ urls: s.turnUrls.split(',').map(x => x.trim()).filter(Boolean), username: s.turnUser, credential: s.turnPass });
  return { iceServers, iceTransportPolicy: s.forceRelay && s.turnUrls ? 'relay' : 'all' };
}

// ---------------------------------------------------------------- Link (one peer connection)
export class Link {
  constructor(pc) {
    this.pc = pc;
    this.onmessage = null; this.onclose = null;
    this.closed = false; this.meta = {};
    this.r = pc.createDataChannel('r', { negotiated: true, id: 0, ordered: true });
    this.u = pc.createDataChannel('u', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    this.r.onmessage = e => this._recv(e.data);
    this.u.onmessage = e => this._recv(e.data);
    this.r.onclose = () => this._closed();
    this.opened = new Promise(res => { this.r.onopen = () => res(this); });
    pc.addEventListener('connectionstatechange', () => {
      if (['failed', 'closed'].includes(pc.connectionState)) this._closed();
    });
  }
  _recv(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m && this.onmessage) this.onmessage(m, this);
  }
  send(m) { if (this.r.readyState === 'open') { try { this.r.send(JSON.stringify(m)); } catch { /* ignore */ } } }
  sendU(m) {
    if (this.u.readyState === 'open') { try { this.u.send(JSON.stringify(m)); return; } catch { /* fall through */ } }
    this.send(m);
  }
  _closed() { if (this.closed) return; this.closed = true; this.onclose && this.onclose(this); }
  close() { try { this.pc.close(); } catch { /* ignore */ } this._closed(); }
  // 'host' = same network, 'srflx'/'prflx' = direct across the internet, 'relay' = through TURN
  async routeType() {
    try {
      const stats = await this.pc.getStats();
      let pair = null;
      stats.forEach(s => { if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId); });
      if (!pair) stats.forEach(s => { if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated) pair = s; });
      const lc = pair && stats.get(pair.localCandidateId);
      return lc ? lc.candidateType : '?';
    } catch { return '?'; }
  }
}

function waitIce(pc, ms = 3000) {
  return new Promise(res => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, ms);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
}

// ---------------------------------------------------------------- compact codes
// Binary-pack only what WebRTC needs (ICE ufrag/pwd, DTLS fingerprint, UDP candidates) and rebuild
// a minimal data-channel SDP on the other side. ~80 bytes -> ~110 base64url chars (vs ~2 KB of raw SDP).
const ICE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CTYPES = ['host', 'srflx', 'prflx', 'relay'];

function packIceStr(out, str) {
  out.push(str.length);
  let acc = 0, bits = 0;
  for (const ch of str) {
    const v = ICE_CHARS.indexOf(ch);
    if (v < 0) throw new Error('unsupported ICE char');
    acc = (acc << 6) | v; bits += 6;
    while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
  }
  if (bits > 0) out.push((acc << (8 - bits)) & 255);
}
function unpackIceStr(b, o) {
  const len = b[o.i++]; let acc = 0, bits = 0, s = '';
  while (s.length < len) {
    if (bits < 6) { acc = (acc << 8) | b[o.i++]; bits += 8; }
    bits -= 6; s += ICE_CHARS[(acc >> bits) & 63];
  }
  return s;
}

function sdpToBytes(sdp, kind, name) {
  const ufrag = /a=ice-ufrag:(\S+)/.exec(sdp)[1];
  const pwd = /a=ice-pwd:(\S+)/.exec(sdp)[1];
  const fp = /a=fingerprint:sha-256 (\S+)/i.exec(sdp)[1].split(':').map(h => parseInt(h, 16));
  const out = [(1 << 4) | kind];
  if (kind === 1) { const nb = new TextEncoder().encode((name || '').slice(0, 12)); out.push(nb.length, ...nb); }
  packIceStr(out, ufrag); packIceStr(out, pwd);
  out.push(...fp);
  const cands = [];
  const re = /a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ (\w+)/gi;
  let m;
  while ((m = re.exec(sdp))) {
    const [, addr, port, typ] = m;
    let ak, ab;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(addr)) { ak = 0; ab = addr.split('.').map(Number); }
    else if (/^[0-9a-f-]{36}\.local$/i.test(addr)) { ak = 2; ab = addr.slice(0, 36).replace(/-/g, '').match(/../g).map(h => parseInt(h, 16)); }
    else if (addr.includes(':')) {
      ak = 1;
      const parts = addr.split('::'), head = parts[0] ? parts[0].split(':') : [], tail = parts[1] ? parts[1].split(':') : [];
      const groups = [...head, ...new Array(8 - head.length - tail.length).fill('0'), ...tail];
      ab = groups.flatMap(g => { const v = parseInt(g || '0', 16); return [v >> 8, v & 255]; });
    } else continue;
    const ti = CTYPES.indexOf(typ); if (ti < 0) continue;
    cands.push({ head: ti | (ak << 2), ab, port: +port });
  }
  // keep it short: prefer relay, srflx, then host; at most 5 candidates
  cands.sort((a, b) => [3, 1, 2, 0].indexOf(b.head & 3) - [3, 1, 2, 0].indexOf(a.head & 3));
  const picked = cands.slice(0, 5);
  out.push(picked.length);
  for (const c of picked) out.push(c.head, ...c.ab, c.port >> 8, c.port & 255);
  return new Uint8Array(out);
}

function bytesToSdp(b) {
  const o = { i: 1 };
  const kind = b[0] & 15;
  let name = '';
  if (kind === 1) { const n = b[o.i++]; name = new TextDecoder().decode(b.slice(o.i, o.i + n)); o.i += n; }
  const ufrag = unpackIceStr(b, o), pwd = unpackIceStr(b, o);
  const fp = [...b.slice(o.i, o.i + 32)].map(x => x.toString(16).padStart(2, '0').toUpperCase()).join(':'); o.i += 32;
  const n = b[o.i++];
  const lines = [];
  for (let k = 0; k < n; k++) {
    const head = b[o.i++], typ = CTYPES[head & 3], ak = head >> 2;
    let addr;
    if (ak === 0) { addr = [...b.slice(o.i, o.i + 4)].join('.'); o.i += 4; }
    else if (ak === 1) { const g = []; for (let j = 0; j < 16; j += 2) g.push(((b[o.i + j] << 8) | b[o.i + j + 1]).toString(16)); addr = g.join(':'); o.i += 16; }
    else { const h = [...b.slice(o.i, o.i + 16)].map(x => x.toString(16).padStart(2, '0')).join(''); addr = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`; o.i += 16; }
    const port = (b[o.i] << 8) | b[o.i + 1]; o.i += 2;
    const prio = { host: 2122260223, srflx: 1686052607, prflx: 1845501695, relay: 41885439 }[typ] - k;
    lines.push(`a=candidate:${k + 1} 1 udp ${prio} ${addr} ${port} typ ${typ}${typ === 'host' ? '' : ' raddr 0.0.0.0 rport 0'} generation 0`);
  }
  const sdp = ['v=0', `o=- ${Date.now()}${(Math.random() * 1e6) | 0} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', ...lines,
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${fp}`, `a=setup:${kind === 1 ? 'actpass' : 'active'}`,
    'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144'].join('\r\n') + '\r\n';
  return { kind, name, sdp };
}

const b64u = bytes => { let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = str => { const b = str.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(b + '==='.slice((b.length + 3) % 4)), c => c.charCodeAt(0)); };

/** Accepts a bare code or a full link (…#join=CODE / …#reply=CODE). Returns { kind: 'join'|'reply', name, sdp }. */
export function decodeCode(input) {
  const m = /(?:join|reply|c)=([A-Za-z0-9_-]+)/.exec(input);
  const code = (m ? m[1] : input).trim().replace(/[^A-Za-z0-9_-]/g, '');
  let r;
  try { r = bytesToSdp(unb64u(code)); } catch { throw new Error('That code looks incomplete — send the whole link/code.'); }
  if (r.kind !== 1 && r.kind !== 2) throw new Error('Not an Arena Strike code.');
  return { kind: r.kind === 1 ? 'join' : 'reply', name: r.name, sdp: r.sdp };
}

/** Link for a code that opens the game and delivers the code automatically. */
export function codeLink(kind, code) {
  const base = location.origin + location.pathname.replace(/index\.html$/, '');
  return `${base}#${kind}=${code}`;
}

// ---------------------------------------------------------------- manual signaling API
/** Joiner step 1: create a JOIN code. Returns { code, link, finish(replyCodeOrLink) -> Promise<Link>, cancel() } */
export async function createJoinCode(name) {
  const pc = new RTCPeerConnection(rtcConfig());
  const link = new Link(pc);
  await pc.setLocalDescription(await pc.createOffer());
  await waitIce(pc);
  const code = b64u(sdpToBytes(pc.localDescription.sdp, 1, name));
  return {
    code, link: codeLink('join', code),
    async finish(reply) {
      const a = decodeCode(reply);
      if (a.kind !== 'reply') throw new Error('That is a JOIN code — you need the REPLY from the host.');
      await pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
      return Promise.race([link.opened, new Promise((_, rej) => setTimeout(() => rej(new Error(
        'Could not open a direct connection. Make sure the host used YOUR latest join link. Across different networks STUN must be on (Controls → Network); some strict networks also need a TURN relay.')), 20000))]);
    },
    cancel() { try { pc.close(); } catch { /* ignore */ } },
  };
}

/** Host: accept a JOIN code/link. Returns { name, code, link (reply link), conn: Promise<Link> } */
export async function acceptJoinCode(joinCodeOrLink) {
  const o = decodeCode(joinCodeOrLink);
  if (o.kind !== 'join') throw new Error('That is a REPLY code — the host needs your friend\'s JOIN link.');
  const pc = new RTCPeerConnection(rtcConfig());
  const link = new Link(pc);
  await pc.setRemoteDescription({ type: 'offer', sdp: o.sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc);
  const code = b64u(sdpToBytes(pc.localDescription.sdp, 2));
  const conn = Promise.race([link.opened, new Promise((_, rej) => setTimeout(() => { pc.close(); rej(new Error('timeout')); }, 120000))]);
  return { name: o.name, code, link: codeLink('reply', code), conn };
}
