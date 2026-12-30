// Minecraft-style hotbar + inventory. Every gun you carry, your gadgets and stored kill-streak gadgets are items.
// The first 10 (in your own order) sit on the hotbar (keys 1-9, 0 / mouse wheel); the rest are in the inventory
// (I, or the backpack slot): taking one from there swaps it into your selected hotbar slot. Whatever is selected
// is what you hold: guns shoot, gadgets are used with a click (then you're back on your gun).
import { WEAPONS } from '../sim/weapons.js';
import { STREAK_ITEMS, GREN_MAX } from '../sim/gadgets.js';
import { MEDKIT_MAX } from '../sim/constants.js';

export const ITEM_INFO = {
  rifle:     { icon: '🔫', short: 'AR',    desc: 'Full-auto all-rounder' },
  smg:       { icon: '💨', short: 'SMG',   desc: 'Very fast fire, short range' },
  shotgun:   { icon: '💥', short: 'SHOT',  desc: '9 pellets, devastating up close' },
  sniper:    { icon: '🎯', short: 'SNIPE', desc: 'One-shot headshots, aim to scope in' },
  pistol:    { icon: '🔫', short: 'PISTOL', desc: 'Reliable sidearm' },
  gren:      { icon: '💣', short: 'NADE',  name: 'Frag Grenade',    key: 'G', desc: 'Explodes after 2 s · refills over time', verb: 'throw' , cta: 'THROW' },
  cam:       { icon: '📷', short: 'CAM',   name: 'Security Camera', key: 'V', desc: 'Spots enemies on your minimap', verb: 'place' , cta: 'PLACE' },
  xray:      { icon: '👁', short: 'X-RAY', name: 'X-ray Vision',    key: 'X', desc: 'See enemies through walls for 6 s', verb: 'activate' , cta: 'SCAN' },
  med:       { icon: '➕', short: 'MED',   name: 'Medkit',          key: 'H', desc: 'Heals 60 HP over 2.5 s', verb: 'heal' , cta: 'HEAL' },
  uav:       { icon: '🛰', short: 'UAV',   name: 'Recon Drone',     desc: 'Reveals every enemy for 25 s', verb: 'launch' , cta: 'LAUNCH' },
  drone:     { icon: '🤖', short: 'DRONE', name: 'Attack Drone',    desc: 'Hunts enemies for 25 s', verb: 'deploy' , cta: 'DEPLOY' },
  airstrike: { icon: '✈️', short: 'JET',   name: 'Airstrike',       desc: 'A fighter jet bombs the biggest enemy group', verb: 'call in' , cta: 'CALL IN' },
  nuke:      { icon: '☢️', short: 'NUKE',  name: 'Tactical Nuke',   desc: 'Wipes out every enemy after 10 s', verb: 'launch' , cta: 'NUKE' },
};
export const fullHealth = p => Math.ceil(p.hp) >= p.maxHp;
export const itemName = id => ITEM_INFO[id].name || (WEAPONS[id] && WEAPONS[id].name) || id;

export function hotbarItems(p) {
  const items = (p.weapons || []).map((w, i) => ({ k: 'w', i, id: w.id }));
  // grenades / medkits only while you have some (their slot stays reserved, shown empty, until they're back)
  if ((p.gren ?? 0) > 0) items.push({ k: 'g', id: 'gren' });
  items.push({ k: 'g', id: 'cam' }, { k: 'g', id: 'xray' });
  if ((p.medkits ?? 0) > 0) items.push({ k: 'g', id: 'med' });
  for (const id of STREAK_ITEMS) if (p.inv && p.inv[id] > 0) items.push({ k: 's', id });
  return items;
}

// { txt: small corner label, ready: usable now }
export function itemStatus(p, it, now) {
  const cd = t => Math.max(0, (t || 0) - now);
  if (it.k === 'w') { const w = p.weapons[it.i]; const out = w.mag <= 0 && w.reserve === 0; return { txt: out ? 'EMPTY' : String(w.mag), ready: !out }; }
  if (it.k === 's') return { txt: '×' + p.inv[it.id], ready: true };
  switch (it.id) {
    case 'gren': return { txt: `${p.gren ?? 0}/${p.grenMax || GREN_MAX}`, ready: (p.gren ?? 0) > 0 };
    case 'cam': return cd(p.camCd) > 0 ? { txt: Math.ceil(cd(p.camCd)) + 's', ready: false } : { txt: '', ready: true };
    case 'xray': return p.xrayUntil > now ? { txt: 'ON', ready: false } : cd(p.xrayCd) > 0 ? { txt: Math.ceil(cd(p.xrayCd)) + 's', ready: false } : { txt: '', ready: true };
    case 'med': return { txt: `${p.medkits || 0}/${MEDKIT_MAX}`, ready: (p.medkits || 0) > 0 && !(p.healUntil > now) && Math.ceil(p.hp) < p.maxHp };
  }
  return { txt: '', ready: true };
}

export const HOTBAR = 10, INV_COLS = 10, INV_CELL = 78;
export const keyOf = it => it.k === 'w' ? 'w:' + it.id : it.id;

// items in the player's chosen order (new items go to the end: hotbar if there's room, else the inventory)
// Slots are fixed (Minecraft-style): an item you run out of leaves its hotbar slot empty (null) and comes back
// to the same slot; new items take the first empty hotbar slot, else go to the inventory (which has no gaps).
export function arrange(items, order) {
  const m = new Map(items.map(it => [keyOf(it), it]));
  const out = (order || []).map(k => { const it = k && m.get(k); if (it) m.delete(k); return it || null; });
  for (const it of m.values()) { const free = out.findIndex((x, i) => x === null && i < HOTBAR); if (free >= 0) out[free] = it; else out.push(it); }
  const res = out.slice(0, HOTBAR).concat(out.slice(HOTBAR).filter(Boolean));
  while (res.length && res[res.length - 1] === null) res.pop();
  return res;
}
// the order to remember: keys of present items, and the reserved key of each empty hotbar slot
export const orderOf = (items, prev) => items.map((it, i) => it ? keyOf(it) : (i < HOTBAR && prev ? prev[i] ?? null : null));

// inventory grid: storage rows on top, your hotbar row at the bottom. cells[k] = index into the arranged list (-1 empty)
export function invLayout(n) {
  const storage = Math.max(0, n - HOTBAR), rows = Math.max(2, Math.ceil(storage / INV_COLS));
  const cells = [];
  for (let k = 0; k < rows * INV_COLS; k++) cells.push(k < storage ? HOTBAR + k : -1);
  for (let k = 0; k < HOTBAR; k++) cells.push(k < n ? k : -1);
  return { cells, rows: rows + 1 };
}
