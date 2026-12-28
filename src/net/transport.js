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
// A code carries the bare minimum for a WebRTC data connection:
//   flags(1) + DTLS fingerprint(32) + at most two candidates.
// ICE ufrag/pwd are DERIVED from the fingerprint (we set them via SDP before setLocalDescription), so they
// aren't transmitted; if a browser refuses that, they're included and a flag says so.
// Join codes carry one LAN (host/mDNS) + one public (srflx) address. Reply codes carry only the public
// address: the host's LAN address is learned automatically (peer-reflexive) from the joiner's checks.
const ICE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const F = { REPLY: 1, CREDS: 2, MDNS: 4, HOST4: 8, SRFLX: 16, SAMEPORT: 32, RELAY: 64 };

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
async function setLocalShort(pc, desc) {
  try { await pc.setLocalDescription({ type: desc.type, sdp: mungeCreds(desc.sdp) }); return true; }
  catch { await pc.setLocalDescription(desc); return false; }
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
    relay: all.find(c => c.typ === 'relay' && v4(c.addr)),
  };
}

function encodeDesc(sdp, isReply, derived) {
  const c = pickCandidates(sdp);
  let flags = isReply ? F.REPLY : 0;
  const body = [];
  if (!derived) {
    flags |= F.CREDS;
    packIceStr(body, /a=ice-ufrag:(\S+)/.exec(sdp)[1]);
    packIceStr(body, /a=ice-pwd:(\S+)/.exec(sdp)[1]);
  }
  body.push(...fpOf(sdp));
  // LAN candidate: always in join codes; in replies only when there is no public address to offer
  let lanPort = -1;
  if (!isReply || !c.srflx) {
    if (c.mdns) { flags |= F.MDNS; body.push(...c.mdns.addr.slice(0, 36).replace(/-/g, '').match(/../g).map(h => parseInt(h, 16)), c.mdns.port >> 8, c.mdns.port & 255); lanPort = c.mdns.port; }
    else if (c.host4) { flags |= F.HOST4; body.push(...c.host4.addr.split('.').map(Number), c.host4.port >> 8, c.host4.port & 255); lanPort = c.host4.port; }
  }
  if (c.srflx) {
    flags |= F.SRFLX;
    body.push(...c.srflx.addr.split('.').map(Number));
    if (c.srflx.port === lanPort) flags |= F.SAMEPORT; else body.push(c.srflx.port >> 8, c.srflx.port & 255);
  }
  if (c.relay) { flags |= F.RELAY; body.push(...c.relay.addr.split('.').map(Number), c.relay.port >> 8, c.relay.port & 255); }
  return new Uint8Array([flags, ...body]);
}

function decodeDesc(b) {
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
  if (flags & F.MDNS) {
    const h = [...b.slice(o.i, o.i + 16)].map(x => x.toString(16).padStart(2, '0')).join(''); o.i += 16;
    lanPort = port();
    cands.push(['host', `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`, lanPort]);
  } else if (flags & F.HOST4) { const a = ip4(); lanPort = port(); cands.push(['host', a, lanPort]); }
  if (flags & F.SRFLX) { const a = ip4(); cands.push(['srflx', a, flags & F.SAMEPORT ? lanPort : port()]); }
  if (flags & F.RELAY) { const a = ip4(); cands.push(['relay', a, port()]); }
  const prio = { host: 2122260223, srflx: 1686052607, relay: 41885439 };
  const lines = cands.map(([typ, addr, p], k) =>
    `a=candidate:${k + 1} 1 udp ${prio[typ]} ${addr} ${p} typ ${typ}${typ === 'host' ? '' : ' raddr 0.0.0.0 rport 0'} generation 0`);
  const isReply = !!(flags & F.REPLY);
  const sdp = ['v=0', `o=- ${Date.now()}${(Math.random() * 1e6) | 0} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', ...lines,
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${fp}`, `a=setup:${isReply ? 'active' : 'actpass'}`,
    'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144'].join('\r\n') + '\r\n';
  return { kind: isReply ? 'reply' : 'join', sdp };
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
/** Joiner step 1: create a JOIN code. Returns { code, link, finish(replyCodeOrLink) -> Promise<Link>, cancel() } */
export async function createJoinCode(name) {
  const pc = new RTCPeerConnection(rtcConfig());
  const link = new Link(pc);
  const derived = await setLocalShort(pc, await pc.createOffer());
  await waitIce(pc);
  const code = b64u(encodeDesc(pc.localDescription.sdp, false, derived));
  void name;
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
  const derived = await setLocalShort(pc, await pc.createAnswer());
  await waitIce(pc);
  const code = b64u(encodeDesc(pc.localDescription.sdp, true, derived));
  const conn = Promise.race([link.opened, new Promise((_, rej) => setTimeout(() => { pc.close(); rej(new Error('timeout')); }, 120000))]);
  return { name: '', code, link: codeLink('reply', code), conn };
}
