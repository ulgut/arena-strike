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
// Keep only the SDP lines WebRTC needs for a data-channel-only session, then deflate + base64url.
function minifySdp(sdp) {
  const keep = /^(v=|o=|s=|t=|a=group|a=msid-semantic|m=|c=|a=ice-ufrag|a=ice-pwd|a=ice-options|a=fingerprint|a=setup|a=mid|a=sctp-port|a=max-message-size|a=candidate)/;
  return sdp.split(/\r?\n/).filter(l => keep.test(l) && !/ tcp /.test(l)).join('\r\n') + '\r\n';
}
async function pack(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  const cs = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const z = new Uint8Array(await new Response(cs).arrayBuffer());
  let s = ''; for (const b of z) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function unpack(code) {
  const clean = code.trim().replace(/\s+/g, '').replace(/^.*[#?]c=/, '');
  const b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(b64 + '==='.slice((b64.length + 3) % 4)), c => c.charCodeAt(0));
  const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return JSON.parse(await new Response(ds).text());
}

// ---------------------------------------------------------------- manual signaling API
/** Joiner step 1: create a JOIN code. Returns { code, finish(replyCode) -> Promise<Link>, cancel() } */
export async function createJoinCode(name) {
  const pc = new RTCPeerConnection(rtcConfig());
  const link = new Link(pc);
  await pc.setLocalDescription(await pc.createOffer());
  await waitIce(pc);
  const code = await pack({ t: 'j', v: 1, n: name, s: minifySdp(pc.localDescription.sdp) });
  return {
    code,
    async finish(replyCode) {
      let a;
      try { a = await unpack(replyCode); } catch { throw new Error('That reply code looks incomplete — copy the whole thing.'); }
      if (a.t !== 'r') throw new Error('That is not a REPLY code (it should come from the host).');
      await pc.setRemoteDescription({ type: 'answer', sdp: a.s });
      return Promise.race([link.opened, new Promise((_, rej) => setTimeout(() => rej(new Error(
        'Could not open a direct connection. Make sure the host pasted YOUR latest join code. Across different networks STUN must be on (Controls → Network); some strict networks also need a TURN relay.')), 20000))]);
    },
    cancel() { try { pc.close(); } catch { /* ignore */ } },
  };
}

/** Host: accept a JOIN code. Returns { name, code (REPLY code), link: Promise<Link> } */
export async function acceptJoinCode(joinCode) {
  let o;
  try { o = await unpack(joinCode); } catch { throw new Error('That join code looks incomplete — copy the whole thing.'); }
  if (o.t !== 'j') throw new Error('That is not a JOIN code.');
  const pc = new RTCPeerConnection(rtcConfig());
  const link = new Link(pc);
  await pc.setRemoteDescription({ type: 'offer', sdp: o.s });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc);
  const code = await pack({ t: 'r', v: 1, s: minifySdp(pc.localDescription.sdp) });
  const opened = Promise.race([link.opened, new Promise((_, rej) => setTimeout(() => { pc.close(); rej(new Error('timeout')); }, 120000))]);
  return { name: o.n, code, link: opened };
}
