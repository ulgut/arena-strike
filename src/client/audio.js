// WebAudio sound design (no audio files). Guns are layered like real recordings:
//   crack   – supersonic/muzzle transient (very short high-passed noise)
//   body    – band-passed noise burst through a saturating waveshaper (the "bang")
//   thump   – sub-bass pitch drop (chest punch)
//   tail    – convolution reverb with a generated outdoor/yard impulse response (echo off buildings)
//   mech    – action noise: bolt/slide clack, shotgun pump, shell casings tinkling
// Distance adds low-pass filtering and more reverb (far gunfire sounds muffled and echoey).
let ctx = null, master = null, comp = null, reverb = null, reverbIn = null, noiseBuf = null, shaper = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.25;
  // browsers can suspend/interrupt audio (tab switch, device change): resume on the next interaction/visibility
  const resume = () => { if (ctx.state !== 'running') ctx.resume(); };
  addEventListener('pointerdown', resume); addEventListener('keydown', resume); document.addEventListener('visibilitychange', resume);
  master = ctx.createGain();
  master.gain.value = +(localStorage.getItem('fpsg1.vol') ?? 0.6);
  comp.connect(master); master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  // reverb: early slap-back reflections + diffuse exponential tail
  const len = ctx.sampleRate * 2.2;
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const b = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) b[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * 0.5;
    for (const [t, g] of [[0.045, 0.6], [0.09, 0.45], [0.16, 0.35], [0.27, 0.25], [0.41, 0.15]]) {
      const s = Math.floor((t + ch * 0.007) * ctx.sampleRate);
      for (let k = 0; k < 300; k++) b[s + k] += (Math.random() * 2 - 1) * g * (1 - k / 300);
    }
  }
  reverb = ctx.createConvolver(); reverb.buffer = ir;
  reverbIn = ctx.createGain(); reverbIn.gain.value = 1;
  const rvOut = ctx.createGain(); rvOut.gain.value = 0.4;
  reverbIn.connect(reverb); reverb.connect(rvOut); rvOut.connect(comp);
  shaper = ctx.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 3.5); }
  shaper.curve = curve;
}
// test hook (no UI): audio context state, active voices and current output level (RMS) of the master bus
let probeAn = null;
export function _audioProbe() {
  if (!ctx) return null;
  if (!probeAn) { probeAn = ctx.createAnalyser(); probeAn.fftSize = 2048; master.connect(probeAn); }
  const d = new Float32Array(probeAn.fftSize); probeAn.getFloatTimeDomainData(d);
  let e = 0; for (const v of d) e += v * v;
  return { state: ctx.state, voices, rms: Math.sqrt(e / d.length), t: ctx.currentTime };
}

export function setVolume(v) { localStorage.setItem('fpsg1.vol', v); if (master) master.gain.value = v; }

// output chain for one sound: [source] -> gain -> lowpass(distance) -> panner -> compressor (+ reverb send)
function chain(vol, pan, dist, wet) {
  const g = ctx.createGain(); g.gain.value = vol;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.value = Math.max(900, 18000 / (1 + dist / 12));
  g.connect(lp);
  let out = lp;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); lp.connect(p); out = p; }
  out.connect(comp);
  const send = ctx.createGain(); send.gain.value = wet * Math.min(1.8, 1 + dist / 40); out.connect(send); send.connect(reverbIn);   // capped: distant fire used to flood the reverb
  return g;
}

function noise(dest, t, dur, { type = 'bandpass', f = 1000, q = 1, vol = 1, attack = 0.001, curve = 1, f2 } = {}) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur * curve);
  s.connect(fl); fl.connect(g); g.connect(dest);
  s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  return g;
}
function tone(dest, t, dur, f0, f1, { type = 'sine', vol = 1, attack = 0.002 } = {}) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
}
function distorted(dest) { const s = ctx.createWaveShaper(); s.curve = shaper.curve; s.oversample = '2x'; s.connect(dest); return s; }

// per-gun voicing
const GUN = {
  //        crack   body freq/len/q        thump f0->f1, len     vol   reverb  mech
  pistol:  { crack: 0.6, bf: 1500, bl: 0.09, bq: 0.9, th: [180, 60, 0.09], vol: 0.8, wet: 0.35, mech: 'slide' },
  rifle:   { crack: 0.8, bf: 1150, bl: 0.11, bq: 0.8, th: [150, 45, 0.11], vol: 0.85, wet: 0.4, mech: 'auto' },
  smg:     { crack: 0.5, bf: 1900, bl: 0.07, bq: 1.0, th: [200, 70, 0.07], vol: 0.65, wet: 0.3, mech: 'auto' },
  shotgun: { crack: 0.7, bf: 650, bl: 0.22, bq: 0.6, th: [110, 35, 0.2], vol: 1.0, wet: 0.55, mech: 'pump' },
  sniper:  { crack: 1.0, bf: 850, bl: 0.2, bq: 0.6, th: [100, 30, 0.25], vol: 1.0, wet: 0.7, mech: 'bolt' },
  drone:   { crack: 0.3, bf: 2600, bl: 0.05, bq: 1.2, th: [260, 120, 0.05], vol: 0.4, wet: 0.2, mech: null },
};

function gunshot(w, vol, pan, dist) {
  const g = GUN[w] || GUN.rifle;
  const t = ctx.currentTime + 0.001;
  const out = chain(vol * g.vol, pan, dist, g.wet);
  const v = 0.92 + Math.random() * 0.16; // slight per-shot variation
  noise(out, t, 0.012, { type: 'highpass', f: 3000, vol: g.crack, attack: 0.0005 });
  const body = distorted(out);
  noise(body, t, g.bl * v, { type: 'bandpass', f: g.bf * v, q: g.bq, vol: 1.2, attack: 0.001, f2: g.bf * 0.5 });
  noise(out, t, g.bl * 1.8, { type: 'lowpass', f: 700, vol: 0.6, attack: 0.002 });
  tone(out, t, g.th[2], g.th[0] * v, g.th[1], { vol: 1.1 });
  if (dist > 25) return; // mechanics are inaudible far away
  const mv = Math.min(1, 6 / (1 + dist));
  const clack = (dt, f, vv = 0.35) => noise(out, t + dt, 0.025, { type: 'bandpass', f, q: 6, vol: vv * mv });
  if (g.mech === 'auto') clack(0.035, 4200, 0.18);
  if (g.mech === 'slide') clack(0.04, 3800, 0.25);
  if (g.mech === 'pump') { clack(0.38, 1800, 0.5); clack(0.5, 2400, 0.55); }
  if (g.mech === 'bolt') { clack(0.55, 2000, 0.5); clack(0.7, 2900, 0.45); clack(0.85, 2200, 0.5); }
  // shell casings tinkling on the ground
  if (g.mech && g.mech !== 'pump' && Math.random() < 0.5) {
    const d0 = 0.25 + Math.random() * 0.2;
    for (let i = 0; i < 3; i++) tone(out, t + d0 + i * 0.06, 0.05, 5200 + Math.random() * 2500, 5000, { vol: 0.05 * mv * (1 - i * 0.3) });
  }
}

/** dist in meters, pan -1..1 */
// Voice limiting: never more than MAX_VOICES sounds at once; faint far-away ones are dropped first.
const MAX_VOICES = 32;
const VOICE_LEN = { shot: 0.7, boom: 2, jet: 4, chopper: 3, siren: 1, nuke: 5, wind: 1.6 };
let voices = 0;
export function sfx(name, { dist = 0, pan = 0, w } = {}) {
  if (!ctx) return;
  if (ctx.state !== 'running') ctx.resume();
  const t = ctx.currentTime + 0.001;
  const att = 1 / (1 + dist / 18);
  if (att < 0.04) return;
  const important = dist < 25 || ['kill', 'hit', 'head', 'power', 'nuke', 'siren', 'win', 'lose', 'pickup', 'reload', 'click', 'dual', 'comms', 'beep', 'chute', 'land'].includes(name);
  if (voices >= MAX_VOICES && !important) return;
  if (voices >= MAX_VOICES * 1.5) return;
  voices++; setTimeout(() => { voices--; }, (VOICE_LEN[name] || 0.4) * 1000);
  if (name === 'shot') { gunshot(w, att, pan, dist); return; }
  const o = chain(att, pan, dist, 0.25);
  switch (name) {
    case 'hit': tone(o, t, 0.05, 1900, 1700, { type: 'square', vol: 0.1 }); break;
    case 'head': tone(o, t, 0.09, 2700, 2500, { type: 'square', vol: 0.13 }); tone(o, t + 0.04, 0.08, 3300, 3200, { vol: 0.15 }); break;
    case 'kill': tone(o, t, 0.12, 880, 880, { type: 'square', vol: 0.1 }); tone(o, t + 0.09, 0.22, 1320, 1320, { type: 'square', vol: 0.1 }); break;
    case 'hurt': noise(o, t, 0.15, { type: 'lowpass', f: 500, vol: 0.5 }); tone(o, t, 0.15, 160, 90, { type: 'sawtooth', vol: 0.12 }); break;
    case 'death': tone(o, t, 0.6, 300, 60, { type: 'sawtooth', vol: 0.2 }); break;
    case 'pickup': tone(o, t, 0.1, 660, 990, { vol: 0.3 }); tone(o, t + 0.08, 0.15, 990, 1320, { vol: 0.3 }); break;
    case 'power': tone(o, t, 0.5, 300, 1200, { type: 'sawtooth', vol: 0.12 }); tone(o, t + 0.1, 0.5, 450, 1800, { vol: 0.18 }); break;
    case 'reload': noise(o, t, 0.04, { f: 3000, q: 4, vol: 0.4 }); noise(o, t + 0.28, 0.05, { f: 2300, q: 4, vol: 0.45 }); noise(o, t + 0.36, 0.04, { f: 3400, q: 5, vol: 0.3 }); break;
    case 'jump': noise(o, t, 0.08, { type: 'lowpass', f: 500, vol: 0.15 }); break;
    case 'throw': noise(o, t, 0.25, { type: 'bandpass', f: 900, q: 0.7, vol: 0.25, f2: 300 }); tone(o, t, 0.05, 2400, 2000, { type: 'square', vol: 0.05 }); break;
    case 'beep': tone(o, t, 0.08, 1500, 1500, { type: 'square', vol: 0.08 }); tone(o, t + 0.12, 0.08, 2000, 2000, { type: 'square', vol: 0.08 }); break;
    case 'comms': tone(o, t, 0.06, 1200, 1200, { vol: 0.15 }); tone(o, t + 0.07, 0.1, 1600, 1600, { vol: 0.15 }); break;
    case 'boom': {
      const big = (w === 'airstrike') ? 1.4 : 1;
      const b = distorted(o);
      noise(b, t, 0.4 * big, { type: 'lowpass', f: 2500, vol: 1.3, attack: 0.001, f2: 200 });
      noise(o, t, 1.6 * big, { type: 'lowpass', f: 400, vol: 0.9, attack: 0.005, f2: 60 });
      tone(o, t, 0.6 * big, 90, 22, { vol: 1.4 });
      for (let i = 0; i < 5; i++) noise(o, t + 0.15 + Math.random() * 0.6, 0.08, { type: 'bandpass', f: 1500 + Math.random() * 2000, q: 3, vol: 0.15 }); // debris
      break;
    }
    case 'jet': {
      // fly-by: rising then falling roar with a doppler-ish sweep
      const n = noise(o, t, 4, { type: 'bandpass', f: 400, q: 0.6, vol: 0.9, attack: 1.6, curve: 1, f2: 120 });
      void n;
      const s = ctx.createOscillator(); s.type = 'sawtooth'; s.frequency.setValueAtTime(260, t); s.frequency.linearRampToValueAtTime(330, t + 1.7); s.frequency.exponentialRampToValueAtTime(120, t + 3.6);
      const sg = ctx.createGain(); sg.gain.setValueAtTime(0.0001, t); sg.gain.exponentialRampToValueAtTime(0.08, t + 1.7); sg.gain.exponentialRampToValueAtTime(0.0001, t + 3.8);
      s.connect(sg); sg.connect(o); s.start(t); s.stop(t + 4);
      break;
    }
    case 'siren': {
      const s = ctx.createOscillator(); s.type = 'sawtooth';
      s.frequency.setValueAtTime(500, t); s.frequency.linearRampToValueAtTime(900, t + 0.45); s.frequency.linearRampToValueAtTime(500, t + 0.9);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2000;
      s.connect(f); f.connect(g); g.connect(o); s.start(t); s.stop(t + 1);
      break;
    }
    case 'nuke': {
      const b = distorted(o);
      noise(b, t, 1.2, { type: 'lowpass', f: 3000, vol: 1.6, f2: 100 });
      noise(o, t, 5, { type: 'lowpass', f: 300, vol: 1.2, attack: 0.05, f2: 30 });
      tone(o, t, 3, 60, 15, { vol: 1.6 });
      break;
    }
    case 'chopper': {
      // rotor "whup-whup" for a few seconds
      if (dist > 140) break;
      for (let i = 0; i < 20; i++) noise(o, t + i * 0.13, 0.09, { type: 'lowpass', f: 260, vol: 0.8 * Math.min(1, (20 - i) / 8), attack: 0.01 });
      break;
    }
    case 'wind': noise(o, t, 1.6, { type: 'bandpass', f: 600, q: 0.4, vol: 0.35, attack: 0.3, f2: 300 }); break;
    case 'chute': noise(o, t, 0.35, { type: 'highpass', f: 900, vol: 0.5, attack: 0.01 }); tone(o, t, 0.25, 140, 60, { vol: 0.4 }); break;
    case 'land': noise(o, t, 0.2, { type: 'lowpass', f: 300, vol: 0.8 }); tone(o, t, 0.15, 90, 40, { vol: 0.6 }); break;
    case 'dual': [392, 523, 659, 784].forEach((f, i) => tone(o, t + i * 0.08, 0.25, f, f, { type: 'square', vol: 0.08 })); break;
    case 'win': [523, 659, 784, 1047].forEach((f, i) => tone(o, t + i * 0.15, 0.4, f, f, { type: 'triangle', vol: 0.25 })); break;
    case 'lose': [392, 330, 262].forEach((f, i) => tone(o, t + i * 0.2, 0.5, f, f, { type: 'triangle', vol: 0.25 })); break;
    case 'click': tone(o, t, 0.04, 1200, 900, { type: 'square', vol: 0.06 }); break;
  }
}
