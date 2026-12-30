// Maps are generated procedurally (see procgen.js) from a theme, a seed and a size. Every machine that gets the
// same three values builds the identical map, so online play only has to share them.
import { generateMap, THEMES } from './procgen.js';

export const MAP_SIZES = { small: 240, large: 480, huge: 960 };
export const DEFAULT_SIZE = 'large';

// Theme list for menus (id, name, desc, theme colours). Not a playable map by itself: use getMap().
export const MAPS = Object.values(THEMES).map(t => ({ id: t.id, name: t.name, desc: t.desc, theme: t.theme }));
export const MAP_BY_ID = Object.fromEntries(MAPS.map(m => [m.id, m]));

export const randomSeed = () => (Math.random() * 0x7fffffff) | 0 || 1;
export const sizeOf = s => MAP_SIZES[s] || (typeof s === 'number' ? s : MAP_SIZES[DEFAULT_SIZE]);

const cache = new Map();
export function getMap(id, seed = 1, size = DEFAULT_SIZE) {
  const S = sizeOf(size), key = `${id}:${seed}:${S}`;
  if (!cache.has(key)) {
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    const m = generateMap(id, seed, S);
    m.key = key;
    cache.set(key, m);
  }
  return cache.get(key);
}
