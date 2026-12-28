// Procedural canvas textures (no image assets needed).
import * as THREE from 'three';

const cache = new Map();

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function canvas(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

function noise(ctx, size, amount, r, scale = 1) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount * scale;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

function blotches(ctx, size, n, r, dark = true, alpha = 0.06) {
  for (let i = 0; i < n; i++) {
    const x = r() * size, y = r() * size, rad = 10 + r() * 40;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const c = dark ? '0,0,0' : '255,255,255';
    g.addColorStop(0, `rgba(${c},${alpha})`); g.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = g; ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}

const painters = {
  concrete(ctx, s, r) {
    ctx.fillStyle = '#e8e8e8'; ctx.fillRect(0, 0, s, s);
    blotches(ctx, s, 40, r, true, 0.07); blotches(ctx, s, 20, r, false, 0.05);
    noise(ctx, s, 26, r);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, s - 2, s - 2);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for (const [x, y] of [[12, 12], [s - 12, 12], [12, s - 12], [s - 12, s - 12]]) { ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); }
  },
  metal(ctx, s, r) {
    ctx.fillStyle = '#d6d9dd'; ctx.fillRect(0, 0, s, s);
    // diamond plate
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    for (let y = 0; y < s; y += 16) for (let x = (y / 16) % 2 ? 8 : 0; x < s; x += 16) {
      ctx.save(); ctx.translate(x + 4, y + 4); ctx.rotate(0.7); ctx.fillRect(-5, -1.5, 10, 3); ctx.restore();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 3; ctx.strokeRect(1.5, 1.5, s - 3, s - 3);
    blotches(ctx, s, 25, r, true, 0.08);
    noise(ctx, s, 14, r);
  },
  crate(ctx, s, r) {
    ctx.fillStyle = '#a0713f'; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? '#94683a' : '#a87842'; ctx.fillRect(0, i * s / 6, s, s / 6);
      ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(0, i * s / 6, s, 2);
    }
    ctx.strokeStyle = '#6b4724'; ctx.lineWidth = s / 12;
    ctx.strokeRect(s / 24, s / 24, s - s / 12, s - s / 12);
    ctx.beginPath(); ctx.moveTo(s / 12, s / 12); ctx.lineTo(s - s / 12, s - s / 12); ctx.stroke();
    noise(ctx, s, 22, r);
  },
  container(ctx, s, r) {
    ctx.fillStyle = '#e0e0e0'; ctx.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 16) {
      const g = ctx.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.25)'); g.addColorStop(0.5, 'rgba(255,255,255,0.2)'); g.addColorStop(1, 'rgba(0,0,0,0.25)');
      ctx.fillStyle = g; ctx.fillRect(x, 0, 16, s);
    }
    blotches(ctx, s, 30, r, true, 0.1);
    noise(ctx, s, 18, r);
  },
  sand(ctx, s, r) {
    ctx.fillStyle = '#ececec'; ctx.fillRect(0, 0, s, s);
    blotches(ctx, s, 50, r, true, 0.05); blotches(ctx, s, 30, r, false, 0.06);
    noise(ctx, s, 34, r);
  },
  rock(ctx, s, r) {
    ctx.fillStyle = '#dcdcdc'; ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 6 + r() * 14) {
      ctx.fillStyle = `rgba(0,0,0,${0.04 + r() * 0.1})`; ctx.fillRect(0, y, s, 2 + r() * 6);
    }
    blotches(ctx, s, 40, r, true, 0.08);
    noise(ctx, s, 30, r);
  },
  sandstone(ctx, s, r) {
    ctx.fillStyle = '#ececec'; ctx.fillRect(0, 0, s, s);
    const bh = s / 4;
    for (let row = 0; row < 4; row++) {
      const off = row % 2 ? s / 4 : 0;
      for (let x = -off; x < s; x += s / 2) {
        ctx.fillStyle = `rgba(0,0,0,${r() * 0.08})`; ctx.fillRect(x + 2, row * bh + 2, s / 2 - 4, bh - 4);
        ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, row * bh + 1, s / 2 - 2, bh - 2);
      }
    }
    blotches(ctx, s, 30, r, true, 0.06);
    noise(ctx, s, 28, r);
  },
  brick(ctx, s, r) {
    ctx.fillStyle = '#5a3d36'; ctx.fillRect(0, 0, s, s);
    const bh = s / 8, bw = s / 4;
    for (let row = 0; row < 8; row++) {
      const off = row % 2 ? bw / 2 : 0;
      for (let x = -off; x < s; x += bw) {
        const v = 140 + r() * 50;
        ctx.fillStyle = `rgb(${v},${v * 0.55},${v * 0.45})`;
        ctx.fillRect(x + 2, row * bh + 2, bw - 4, bh - 4);
      }
    }
    noise(ctx, s, 20, r);
  },
  asphalt(ctx, s, r) {
    ctx.fillStyle = '#d0d0d0'; ctx.fillRect(0, 0, s, s);
    noise(ctx, s, 60, r);
    blotches(ctx, s, 25, r, true, 0.12);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(s / 2 - 3, 0, 6, s / 2);
  },
  plaster(ctx, s, r) {
    ctx.fillStyle = '#e6e6e6'; ctx.fillRect(0, 0, s, s);
    blotches(ctx, s, 40, r, true, 0.05);
    noise(ctx, s, 16, r);
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(0, s - 10, s, 10);
  },
};

export function getTexture(name) {
  if (cache.has(name)) return cache.get(name);
  const p = painters[name];
  if (!p) return null;
  const [c, ctx] = canvas(256);
  p(ctx, 256, rng(name.length * 7919 + name.charCodeAt(0)));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(name, t);
  return t;
}

export function radialSprite(inner, outer = 'rgba(0,0,0,0)') {
  const key = 'rad:' + inner;
  if (cache.has(key)) return cache.get(key);
  const [c, ctx] = canvas(64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner); g.addColorStop(0.35, inner.replace(/[\d.]+\)$/, '0.6)')); g.addColorStop(1, outer);
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  return t;
}

export function textSprite(text, color = '#fff') {
  const [c, ctx] = [document.createElement('canvas'), null];
  c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.font = 'bold 30px system-ui, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.lineWidth = 6; x.strokeStyle = 'rgba(0,0,0,0.75)';
  x.strokeText(text, 128, 32);
  x.fillStyle = color; x.fillText(text, 128, 32);
  void ctx;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
