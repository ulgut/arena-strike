// Headless simulation test: bots-only matches on every map; reports nav stats & match results.
import { Game } from '../src/sim/game.js';
import { MAPS } from '../src/sim/maps.js';
import { TICK } from '../src/sim/constants.js';

for (const map of MAPS) {
  for (const teams of [2, 4]) {
    const t0 = performance.now();
    const g = new Game({ mapId: map.id, teams, killTarget: 25, botLevel: 'hard' });
    g.fillBots(teams === 2 ? 5 : 3);
    const nav = g.ensureNav();
    const tNav = performance.now() - t0;
    const t1 = performance.now();
    let steps = 0, shots = 0, kills = 0, powers = 0, pickups = 0;
    while (!g.over && steps < 60 * 60 * 12) {
      g.step(TICK); steps++;
      for (const e of g.drainEvents()) { if (e.type === 'shot') shots++; if (e.type === 'kill') kills++; if (e.type === 'power') powers++; if (e.type === 'pickup') pickups++; }
    }
    const simMs = performance.now() - t1;
    // check nobody ended inside geometry
    let stuckInside = 0;
    for (const p of g.players.values()) if (p.alive && g.world.collide(p.x, p.y + 0.05, p.z, 0.35, 1.7)) stuckInside++;
    console.log(`${map.id.padEnd(8)} teams=${teams} boxes=${map.boxes.length} nav=${nav.N} main=${nav.main.length} (${tNav.toFixed(0)}ms) | ` +
      `gameTime=${(steps * TICK).toFixed(0)}s over=${g.over} winner=${g.winner} scores=${g.teamScores} shots=${shots} kills=${kills} powers=${powers} pickups=${pickups} insideGeom=${stuckInside} | sim ${(simMs / (steps * TICK) * 1000 / 1000).toFixed(2)}ms per game-second`);
  }
}
