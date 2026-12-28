// Tiny WebAudio synth for game sounds (no audio files needed).
let ctx = null, master = null, noiseBuf = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = +(localStorage.getItem('fpsg1.vol') ?? 0.5);
  master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
export function setVolume(v) { localStorage.setItem('fpsg1.vol', v); if (master) master.gain.value = v; }

function out(vol, pan) {
  const g = ctx.createGain(); g.gain.value = vol;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(master); }
  else g.connect(master);
  return g;
}

function noise(dest, t, dur, freq, q = 1, type = 'lowpass', vol = 1) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); g.connect(dest);
  s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
}
function tone(dest, t, dur, f0, f1, type = 'sine', vol = 1) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
}

const GUN = {
  pistol: { f: 2600, dur: 0.12, thump: 140, vol: 0.7 },
  rifle: { f: 2000, dur: 0.14, thump: 110, vol: 0.75 },
  smg: { f: 3200, dur: 0.09, thump: 160, vol: 0.55 },
  shotgun: { f: 1200, dur: 0.35, thump: 70, vol: 1 },
  sniper: { f: 1600, dur: 0.6, thump: 55, vol: 1 },
};

/** dist in meters, pan -1..1 */
export function sfx(name, { dist = 0, pan = 0, w } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const att = 1 / (1 + dist / 14);
  if (att < 0.03) return;
  const o = out(att, pan);
  switch (name) {
    case 'shot': {
      const g = GUN[w] || GUN.rifle;
      noise(o, t, g.dur, g.f * (dist > 30 ? 0.5 : 1), 0.7, 'lowpass', g.vol);
      tone(o, t, g.dur * 0.8, g.thump * 2, g.thump * 0.5, 'triangle', g.vol * 0.8);
      if (w === 'sniper') noise(o, t + 0.05, 0.5, 600, 0.5, 'lowpass', 0.3);
      break;
    }
    case 'hit': tone(o, t, 0.06, 1800, 1500, 'square', 0.12); break;
    case 'head': tone(o, t, 0.1, 2600, 2400, 'square', 0.15); tone(o, t + 0.04, 0.08, 3200, 3000, 'sine', 0.15); break;
    case 'kill': tone(o, t, 0.12, 880, 880, 'square', 0.12); tone(o, t + 0.09, 0.2, 1320, 1320, 'square', 0.12); break;
    case 'hurt': noise(o, t, 0.15, 400, 1, 'lowpass', 0.5); tone(o, t, 0.15, 160, 90, 'sawtooth', 0.15); break;
    case 'death': tone(o, t, 0.6, 300, 60, 'sawtooth', 0.25); break;
    case 'pickup': tone(o, t, 0.1, 660, 990, 'sine', 0.3); tone(o, t + 0.08, 0.15, 990, 1320, 'sine', 0.3); break;
    case 'power': tone(o, t, 0.5, 300, 1200, 'sawtooth', 0.15); tone(o, t + 0.1, 0.5, 450, 1800, 'sine', 0.2); break;
    case 'reload': noise(o, t, 0.05, 3000, 2, 'bandpass', 0.4); noise(o, t + 0.25, 0.06, 2500, 2, 'bandpass', 0.4); break;
    case 'jump': noise(o, t, 0.08, 500, 1, 'lowpass', 0.15); break;
    case 'win': [523, 659, 784, 1047].forEach((f, i) => tone(o, t + i * 0.15, 0.4, f, f, 'triangle', 0.25)); break;
    case 'lose': [392, 330, 262].forEach((f, i) => tone(o, t + i * 0.2, 0.5, f, f, 'triangle', 0.25)); break;
    case 'click': tone(o, t, 0.04, 1200, 900, 'square', 0.08); break;
  }
}
