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
// ICE: public STUN (lets peers on different networks discover their public address; it never sees game
// traffic). With STUN off, LAN only.

const STUN_DEFAULT = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

export function netSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem('fpsg1.net') || '{}'); } catch { /* ignore */ }
  return { stun: s.stun !== false };
}
export function saveNetSettings(s) { localStorage.setItem('fpsg1.net', JSON.stringify(s)); }

function rtcConfig() {
  const s = netSettings();
  const iceServers = [];
  if (s.stun) iceServers.push({ urls: STUN_DEFAULT });
  return { iceServers };
}

// ---------------------------------------------------------------- live network debug log
// Everything about each connection attempt is recorded here (shown in the Online/Lobby "debug" panel).
export const netlog = [];
const t0 = performance.now();
export function nlog(...a) {
  const line = `[${((performance.now() - t0) / 1000).toFixed(2)}s] ` + a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
  netlog.push(line); if (netlog.length > 600) netlog.shift();
  console.debug('[net]', line);
  for (const fn of netlogListeners) fn();
}
export const netlogListeners = new Set();
nlog('browser:', navigator.userAgent);
nlog('secure context:', String(window.isSecureContext), '| STUN:', JSON.stringify(rtcConfig().iceServers));

const candSummary = c => c ? `${c.type || '?'} ${c.protocol || ''} ${c.address || c.ip || '?'}:${c.port || '?'}${c.relatedAddress ? ' (rel ' + c.relatedAddress + ')' : ''}` : '?';

// Attach state/candidate/error logging to a peer connection.
function instrument(pc, label) {
  pc.addEventListener('icegatheringstatechange', () => nlog(label, 'ICE gathering:', pc.iceGatheringState));
  pc.addEventListener('iceconnectionstatechange', () => { nlog(label, 'ICE connection:', pc.iceConnectionState); if (['failed', 'disconnected'].includes(pc.iceConnectionState)) dumpStats(pc, label); });
  pc.addEventListener('connectionstatechange', () => nlog(label, 'peer connection:', pc.connectionState));
  pc.addEventListener('signalingstatechange', () => nlog(label, 'signaling:', pc.signalingState));
  pc.addEventListener('icecandidate', e => nlog(label, 'local candidate:', e.candidate ? candSummary(e.candidate) : '(end of candidates)'));
  pc.addEventListener('icecandidateerror', e => nlog(label, 'candidate ERROR:', `${e.url || ''} code=${e.errorCode} ${e.errorText || ''} ${e.address || ''}:${e.port || ''}`));
  try { const sctp = () => pc.sctp && pc.sctp.transport; pc.addEventListener('connectionstatechange', () => { const t = sctp(); if (t && !t._logged) { t._logged = true; t.addEventListener('statechange', () => nlog(label, 'DTLS:', t.state)); } }); } catch { /* old browsers */ }
  const iv = setInterval(() => { if (pc.connectionState === 'closed') { clearInterval(iv); return; } if (pc.iceConnectionState === 'checking') dumpStats(pc, label, true); }, 4000);
}

export async function dumpStats(pc, label, brief = false) {
  try {
    const stats = await pc.getStats();
    const pairs = [];
    stats.forEach(s => {
      if (s.type !== 'candidate-pair') return;
      const l = stats.get(s.localCandidateId), r = stats.get(s.remoteCandidateId);
      pairs.push(`${s.state}${s.nominated ? '*' : ''} ${candSummary(l && { type: l.candidateType, protocol: l.protocol, address: l.address, port: l.port })} -> ${candSummary(r && { type: r.candidateType, protocol: r.protocol, address: r.address, port: r.port })} req=${s.requestsSent || 0}/resp=${s.responsesReceived || 0} rtt=${s.currentRoundTripTime ?? '-'}`);
    });
    nlog(label, brief ? 'pairs (checking):' : 'CANDIDATE PAIRS:', pairs.length ? '\n    ' + pairs.join('\n    ') : '(none — no route was even attempted)');
  } catch (e) { nlog(label, 'getStats failed', String(e)); }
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
    this.opened = new Promise(res => { this.r.onopen = () => { nlog('data channel OPEN — connected!'); res(this); }; });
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
  // 'host' = same network, 'srflx'/'prflx' = direct across the internet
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
// A code carries the bare minimum for a WebRTC data connection:
//   flags(1) + DTLS fingerprint(32) + at most two candidates.
// ICE ufrag/pwd are DERIVED from the fingerprint (we set them via SDP before setLocalDescription), so they
// aren't transmitted; if a browser refuses that, they're included and a flag says so.
// Both codes carry (when available): one LAN address (mDNS/host), the public IPv4 (srflx) and the
// public IPv6 address. IPv6 often connects directly (no NAT) both on home Wi-Fi and across the internet.
const ICE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const F = { REPLY: 1, CREDS: 2, MDNS: 4, HOST4: 8, SRFLX: 16, SAMEPORT: 32, RELAY: 64, SRFLX6: 128 };

function bitsToIce(bytes, n) {
  let acc = 0, bits = 0, i = 0, s = '';
  while (s.length < n) { if (bits < 6) { acc = ((acc << 8) | bytes[i++ % bytes.length]) & 0xffff; bits += 8; } bits -= 6; s += ICE_CHARS[(acc >> bits) & 63]; }
  return s;
}
function deriveCreds(fp) { const t = bitsToIce(fp, 26); return { ufrag: t.slice(0, 4), pwd: t.slice(4) }; }

function packIceStr(out, str) {
  out.push(str.length);
  let acc = 0, bits = 0;
  for (const ch of str) {
    const v = ICE_CHARS.indexOf(ch);
    if (v < 0) throw new Error('unsupported ICE char');
    acc = ((acc << 6) | v) & 0xffff; bits += 6;
    while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
  }
  if (bits > 0) out.push((acc << (8 - bits)) & 255);
}
function unpackIceStr(b, o) {
  const len = b[o.i++]; let acc = 0, bits = 0, s = '';
  while (s.length < len) { if (bits < 6) { acc = ((acc << 8) | b[o.i++]) & 0xffff; bits += 8; } bits -= 6; s += ICE_CHARS[(acc >> bits) & 63]; }
  return s;
}

const fpOf = sdp => /a=fingerprint:sha-256 (\S+)/i.exec(sdp)[1].split(':').map(h => parseInt(h, 16));

// Rewrite ufrag/pwd in a local description to the fingerprint-derived values. Returns {sdp, derived}.
function mungeCreds(sdp) {
  const c = deriveCreds(fpOf(sdp));
  return sdp.replace(/a=ice-ufrag:\S+/g, 'a=ice-ufrag:' + c.ufrag).replace(/a=ice-pwd:\S+/g, 'a=ice-pwd:' + c.pwd);
}
// Returns true only if the browser is REALLY using the fingerprint-derived ICE credentials. Some browsers
// accept the rewritten SDP but keep their own credentials; then the real ones must go into the code.
async function setLocalShort(pc, desc) {
  const want = deriveCreds(fpOf(desc.sdp));
  // debug: behave like a browser that ignores rewritten ICE credentials (used by the e2e suite)
  if (localStorage.getItem('fpsg1.noderive')) { await pc.setLocalDescription(desc); return false; }
  try { await pc.setLocalDescription({ type: desc.type, sdp: mungeCreds(desc.sdp) }); }
  catch { await pc.setLocalDescription(desc); return false; }
  const got = pc.localDescription.sdp;
  return got.includes('a=ice-ufrag:' + want.ufrag) && got.includes('a=ice-pwd:' + want.pwd);
}

function pickCandidates(sdp) {
  const all = [];
  const re = /a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ (\w+)/gi;
  let m;
  while ((m = re.exec(sdp))) all.push({ addr: m[1], port: +m[2], typ: m[3] });
  const v4 = a => /^\d+\.\d+\.\d+\.\d+$/.test(a);
  return {
    mdns: all.find(c => c.typ === 'host' && /^[0-9a-f-]{36}\.local$/i.test(c.addr)),
    host4: all.find(c => c.typ === 'host' && v4(c.addr) && !c.addr.startsWith('169.254.')),
    srflx: all.find(c => c.typ === 'srflx' && v4(c.addr)),
    srflx6: all.find(c => (c.typ === 'srflx' || (c.typ === 'host' && !/\.local$/.test(c.addr))) && c.addr.includes(':') && !/^f[cde]/i.test(c.addr)),
    relay: all.find(c => c.typ === 'relay' && v4(c.addr)),
  };
}

// Same-Wi-Fi helper: browsers hide the LAN IP behind a random .local name but the PORT is real. If the player
// tells us their LAN IP, we pair it with that port: the other side can then reach this machine directly,
// without .local (mDNS) lookups or router hairpinning. Only one of the two players needs to set it.
export const lanIp = () => { const v = (localStorage.getItem('fpsg1.lanip') || '').trim(); const parts = v.split('.'); return parts.length === 4 && parts.every(x => /^\d{1,3}$/.test(x) && +x <= 255) ? v : ''; };
export const setLanIp = v => localStorage.setItem('fpsg1.lanip', (v || '').trim());

function encodeDesc(sdp, isReply, derived, refFp) {
  const c = pickCandidates(sdp);
  const ip = lanIp();
  if (ip && c.mdns && !c.host4) { c.host4 = { addr: ip, port: c.mdns.port, typ: 'host' }; nlog('using entered LAN IP', ip + ':' + c.mdns.port, '(port of the hidden .local candidate)'); }
  let flags = isReply ? F.REPLY : 0;
  const body = [];
  if (!derived) {
    flags |= F.CREDS;
    packIceStr(body, /a=ice-ufrag:(\S+)/.exec(sdp)[1]);
    packIceStr(body, /a=ice-pwd:(\S+)/.exec(sdp)[1]);
  }
  body.push(...fpOf(sdp));
  let lanPort = -1;
  if (c.host4 && c.mdns) { flags |= F.HOST4; body.push(...c.host4.addr.split('.').map(Number), c.host4.port >> 8, c.host4.port & 255); lanPort = c.host4.port; c.host4 = null; }
  {
    if (c.mdns) { flags |= F.MDNS; body.push(...c.mdns.addr.slice(0, 36).replace(/-/g, '').match(/../g).map(h => parseInt(h, 16)), c.mdns.port >> 8, c.mdns.port & 255); lanPort = c.mdns.port; }
    else if (c.host4 && !(flags & F.HOST4)) { flags |= F.HOST4; body.push(...c.host4.addr.split('.').map(Number), c.host4.port >> 8, c.host4.port & 255); lanPort = c.host4.port; }
  }
  if (c.srflx) {
    flags |= F.SRFLX;
    body.push(...c.srflx.addr.split('.').map(Number));
    if (c.srflx.port === lanPort) flags |= F.SAMEPORT; else body.push(c.srflx.port >> 8, c.srflx.port & 255);
  }
  if (c.relay) { flags |= F.RELAY; body.push(...c.relay.addr.split('.').map(Number), c.relay.port >> 8, c.relay.port & 255); }
  if (c.srflx6) { flags |= F.SRFLX6; body.push(...ip6Bytes(c.srflx6.addr), c.srflx6.port >> 8, c.srflx6.port & 255); }
  if (isReply && refFp) body.push(refFp[0], refFp[1]);   // which join code this reply answers
  return new Uint8Array([flags, ...body]);
}

function ip6Bytes(addr) {
  const parts = addr.split('::'), head = parts[0] ? parts[0].split(':') : [], tail = parts[1] ? parts[1].split(':') : [];
  const groups = [...head, ...new Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail];
  return groups.flatMap(g => { const v = parseInt(g || '0', 16); return [v >> 8, v & 255]; });
}

function decodeDesc(b) {
  const r = decodeDescInner(b);
  nlog('decoded', r.kind, 'code: flags=' + b[0].toString(2).padStart(8, '0'), r.kind === 'reply' ? `(answers join code #${r.ref || '?'})` : `(join code #${r.fpRef})`, '\n    ' + r.sdp.split('\r\n').filter(l => /^a=(candidate|ice-ufrag|ice-pwd|setup|fingerprint)/.test(l)).join('\n    '));
  return r;
}

function decodeDescInner(b) {
  const o = { i: 1 }, flags = b[0];
  let ufrag, pwd;
  if (flags & F.CREDS) { ufrag = unpackIceStr(b, o); pwd = unpackIceStr(b, o); }
  const fpBytes = b.slice(o.i, o.i + 32); o.i += 32;
  if (fpBytes.length < 32) throw new Error('short');
  if (!(flags & F.CREDS)) ({ ufrag, pwd } = deriveCreds(fpBytes));
  const fp = [...fpBytes].map(x => x.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const port = () => { const p = (b[o.i] << 8) | b[o.i + 1]; o.i += 2; return p; };
  const ip4 = () => { const a = [...b.slice(o.i, o.i + 4)].join('.'); o.i += 4; return a; };
  const cands = [];
  let lanPort = 0;
  if ((flags & F.HOST4) && (flags & F.MDNS)) { const a = ip4(); lanPort = port(); cands.push(['host', a, lanPort]); }
  if (flags & F.MDNS) {
    const h = [...b.slice(o.i, o.i + 16)].map(x => x.toString(16).padStart(2, '0')).join(''); o.i += 16;
    lanPort = port();
    cands.push(['host', `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`, lanPort]);
  } else if (flags & F.HOST4) { const a = ip4(); lanPort = port(); cands.push(['host', a, lanPort]); }
  if (flags & F.SRFLX) { const a = ip4(); cands.push(['srflx', a, flags & F.SAMEPORT ? lanPort : port()]); }
  if (flags & F.RELAY) { const a = ip4(); cands.push(['relay', a, port()]); }
  if (flags & F.SRFLX6) { const g = []; for (let j = 0; j < 16; j += 2) g.push(((b[o.i + j] << 8) | b[o.i + j + 1]).toString(16)); o.i += 16; cands.push(['srflx', g.join(':'), port()]); }
  const prio = { host: 2122260223, srflx: 1686052607, relay: 41885439 };
  const lines = cands.map(([typ, addr, p], k) =>
    `a=candidate:${k + 1} 1 udp ${prio[typ]} ${addr} ${p} typ ${typ}${typ === 'host' ? '' : ' raddr 0.0.0.0 rport 0'} generation 0`);
  const isReply = !!(flags & F.REPLY);
  const ref = isReply && b.length - o.i >= 2 ? (b[o.i] << 8 | b[o.i + 1]).toString(16).padStart(4, '0') : null;
  const sdp = ['v=0', `o=- ${Date.now()}${(Math.random() * 1e6) | 0} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', ...lines,
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${fp}`, `a=setup:${isReply ? 'active' : 'actpass'}`,
    'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144'].join('\r\n') + '\r\n';
  return { kind: isReply ? 'reply' : 'join', sdp, ref, fpRef: [...fpBytes.slice(0, 2)].map(x => x.toString(16).padStart(2, '0')).join('') };
}

const b64u = bytes => { let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = str => { const b = str.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(b + '==='.slice((b.length + 3) % 4)), c => c.charCodeAt(0)); };

/** Accepts a bare code or a full link (…#j=CODE / …#r=CODE). Returns { kind: 'join'|'reply', sdp }. */
export function decodeCode(input) {
  const m = /(?:[#?&](?:j|r|join|reply)=)([A-Za-z0-9_-]+)/.exec(input);
  const code = (m ? m[1] : input).trim().replace(/[^A-Za-z0-9_-]/g, '');
  try { return decodeDesc(unb64u(code)); } catch { throw new Error('That code looks incomplete — send the whole link/code.'); }
}

/** Link for a code that opens the game and delivers the code automatically. */
export function codeLink(kind, code) {
  const base = location.origin + location.pathname.replace(/index\.html$/, '');
  return `${base}#${kind === 'join' ? 'j' : 'r'}=${code}`;
}

// ---------------------------------------------------------------- manual signaling API
// ---------------------------------------------------------------- invite / reply flow (same as Lazer)
// The HOST creates an INVITE (WebRTC offer) per friend. The FRIEND opens it and creates a REPLY (answer); the
// friend's browser starts connectivity checks immediately, OUTBOUND to the host, so the connection comes up while
// the reply link is still being passed back — and it works even if the friend's firewall drops incoming traffic.
// The host applies the reply (matched to its invite) whenever it arrives, and DTLS completes.
const pendingInvites = new Map();   // ref -> { pc, link, code }

/** Host: create an invite. Returns { code, link (URL), ref } */
export async function createInvite() {
  nlog('=== HOST: creating an invite');
  const pc = new RTCPeerConnection(rtcConfig());
  instrument(pc, 'host');
  const link = new Link(pc);
  const derived = await setLocalShort(pc, await pc.createOffer());
  nlog('host: derived ICE credentials accepted by this browser:', String(derived));
  await waitIce(pc);
  const code = b64u(encodeDesc(pc.localDescription.sdp, false, derived));
  const ref = fpOf(pc.localDescription.sdp).slice(0, 2).map(x => x.toString(16).padStart(2, '0')).join('');
  pendingInvites.set(ref, { pc, link, code });
  while (pendingInvites.size > 8) { const [k, v] = pendingInvites.entries().next().value; try { v.pc.close(); } catch { /* ignore */ } pendingInvites.delete(k); }
  nlog(`host: invite #${ref}`, code.length + ' chars', `(${pendingInvites.size} invite(s) open)`);
  return { code, link: codeLink('join', code), ref };
}

/** Friend: accept an invite. Returns { code, link (reply URL), conn: Promise<Link> } */
export async function acceptInvite(inviteCodeOrLink) {
  const o = decodeCode(inviteCodeOrLink);
  if (o.kind !== 'join') throw new Error('That is a REPLY link — open the INVITE link the host sent you.');
  nlog('=== FRIEND: accepting an invite');
  const pc = new RTCPeerConnection(rtcConfig());
  instrument(pc, 'friend');
  const link = new Link(pc);
  await pc.setRemoteDescription({ type: 'offer', sdp: o.sdp });
  const derived = await setLocalShort(pc, await pc.createAnswer());
  nlog('friend: derived ICE credentials accepted by this browser:', String(derived));
  await waitIce(pc);
  const code = b64u(encodeDesc(pc.localDescription.sdp, true, derived, fpOf(o.sdp)));
  nlog('friend: reply code', code.length + ' chars — connectivity checks to the host have started');
  const conn = Promise.race([link.opened, new Promise((_, rej) => setTimeout(() => { pc.close(); rej(new Error('timeout')); }, 15 * 60000))]);
  return { code, link: codeLink('reply', code), conn };
}

/** Host: apply a friend's REPLY to the invite it answers. Resolves with the Link once connected. */
export async function applyReply(reply) {
  const a = decodeCode(reply);
  if (a.kind !== 'reply') throw new Error('That is an INVITE link — the host needs your friend\'s REPLY link.');
  let entry = a.ref && pendingInvites.get(a.ref);
  if (entry) nlog(`host: reply matches invite #${a.ref}`);
  if (!entry) { nlog(`host: reply answers invite #${a.ref}, which this tab doesn't have`); throw new Error('That reply is for an invite from another tab or an old session. Create a new invite.'); }
  const { pc, link } = entry;
  if (pc.remoteDescription) throw new Error('That reply was already used. Create a new invite for this friend.');
  nlog('host: applying reply');
  await pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
  pendingInvites.delete(a.ref);
  return Promise.race([link.opened, new Promise((_, rej) => {
    const fail = () => rej(new Error(diagnose(pc.localDescription.sdp, a.sdp, pc)));
    const t = setTimeout(fail, 30000);
    pc.addEventListener('iceconnectionstatechange', () => { if (pc.iceConnectionState === 'failed') { clearTimeout(t); fail(); } });
  })]);
}

// Human-readable reason for a failed connection, based on which addresses each side could offer.
function diagnose(localSdp, remoteSdp, pc) {
  const c = pickCandidates(localSdp), r = /typ (\w+)/g;
  const remoteTypes = new Set(); let m; while ((m = r.exec(remoteSdp))) remoteTypes.add(m[1]);
  const mine = [c.mdns || c.host4 ? 'local' : null, c.srflx ? 'public IPv4' : null, c.srflx6 ? 'IPv6' : null].filter(Boolean);
  const s = netSettings();
  let why = `Couldn't open a direct connection (ICE ${pc.iceConnectionState}). You offered: ${mine.join(', ') || 'no addresses'}; other side offered: ${[...remoteTypes].join(', ') || 'none'}.`;
  if (!s.stun) why += ' STUN is OFF — only same-Wi-Fi play can work. Turn it on in Controls → Network.';
  else if (!c.srflx && !c.srflx6) why += ' Your network blocked STUN (no public address found) — try a different network.';
  else why += ' Same Wi-Fi on a Mac? macOS blocks browsers from talking to other devices on your network unless allowed: System Settings → Privacy & Security → Local Network → turn on your browser (on BOTH computers), then fully quit (Cmd+Q) and reopen it. Also allow “Local network access” in the site settings (icon left of the address bar). Other tips: make sure the reply was opened in the tab that created the invite; on the same Wi-Fi enter your computer’s local IP in the 🏠 box (one player is enough), make NEW links, and check "client/AP isolation" is off; some strict networks (school/office Wi-Fi, hotspots) block direct connections.';
  return why;
}

