// Minecraft-style hotbar / inventory: every gun you carry, your gadgets and any stored kill-streak gadgets.
// Keys 1-9/0 or the mouse wheel pick a slot; with a gadget selected, click uses it (then you're back on your gun).
// I opens the full inventory grid (move the mouse over an item, click to take it).
import { WEAPONS } from '../sim/weapons.js';
import { STREAK_ITEMS, GREN_MAX } from '../sim/gadgets.js';
import { MEDKIT_MAX } from '../sim/constants.js';

export const ITEM_INFO = {
  rifle:     { icon: '🔫', short: 'AR',    desc: 'Full-auto all-rounder' },
  smg:       { icon: '💨', short: 'SMG',   desc: 'Very fast fire, short range' },
  shotgun:   { icon: '💥', short: 'SHOT',  desc: '9 pellets, devastating up close' },
  sniper:    { icon: '🎯', short: 'SNIPE', desc: 'One-shot headshots, aim to scope in' },
  pistol:    { icon: '🔫', short: 'PISTOL', desc: 'Reliable sidearm' },
  gren:      { icon: '💣', short: 'NADE',  name: 'Frag Grenade',    key: 'G', desc: 'Click to throw · refills over time', verb: 'throw' },
  cam:       { icon: '📷', short: 'CAM',   name: 'Security Camera', key: 'V', desc: 'Spots enemies on your minimap', verb: 'place' },
  xray:      { icon: '👁', short: 'X-RAY', name: 'X-ray Vision',    key: 'X', desc: 'See enemies through walls for 6 s', verb: 'activate' },
  med:       { icon: '➕', short: 'MED',   name: 'Medkit',          key: 'H', desc: 'Heals 60 HP over 2.5 s', verb: 'heal' },
  uav:       { icon: '🛰', short: 'UAV',   name: 'Recon Drone',     desc: 'Reveals every enemy for 25 s', verb: 'launch' },
  drone:     { icon: '🤖', short: 'DRONE', name: 'Attack Drone',    desc: 'Hunts enemies for 25 s', verb: 'deploy' },
  airstrike: { icon: '✈️', short: 'JET',   name: 'Airstrike',       desc: 'A fighter jet bombs the biggest enemy group', verb: 'call in' },
  nuke:      { icon: '☢️', short: 'NUKE',  name: 'Tactical Nuke',   desc: 'Wipes out every enemy after 10 s', verb: 'launch' },
};
export const itemName = id => ITEM_INFO[id].name || (WEAPONS[id] && WEAPONS[id].name) || id;

export function hotbarItems(p) {
  const items = (p.weapons || []).map((w, i) => ({ k: 'w', i, id: w.id }));
  for (const id of ['gren', 'cam', 'xray', 'med']) items.push({ k: 'g', id });
  for (const id of STREAK_ITEMS) if (p.inv && p.inv[id] > 0) items.push({ k: 's', id });
  return items;
}

// { txt: small corner label, ready: usable now }
export function itemStatus(p, it, now) {
  const cd = t => Math.max(0, (t || 0) - now);
  if (it.k === 'w') { const w = p.weapons[it.i]; return { txt: String(w.mag), ready: true }; }
  if (it.k === 's') return { txt: '×' + p.inv[it.id], ready: true };
  switch (it.id) {
    case 'gren': return { txt: `${p.gren ?? 0}/${p.grenMax || GREN_MAX}`, ready: (p.gren ?? 0) > 0 };
    case 'cam': return cd(p.camCd) > 0 ? { txt: Math.ceil(cd(p.camCd)) + 's', ready: false } : { txt: '', ready: true };
    case 'xray': return p.xrayUntil > now ? { txt: 'ON', ready: false } : cd(p.xrayCd) > 0 ? { txt: Math.ceil(cd(p.xrayCd)) + 's', ready: false } : { txt: '', ready: true };
    case 'med': return { txt: `${p.medkits || 0}/${MEDKIT_MAX}`, ready: (p.medkits || 0) > 0 && !(p.healUntil > now) };
  }
  return { txt: '', ready: true };
}

export const INV_COLS = 5, INV_CELL = 110;
