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
    let steps = 0, shots = 0, kills = 0, powers = 0, pickups = 0; const kw = {}; let throws = 0, booms = 0;
    while (!g.over && steps < 60 * 60 * 12) {
      g.step(TICK); steps++;
      for (const e of g.drainEvents()) { if (e.type === 'shot') shots++; if (e.type === 'kill') kills++; if (e.type === 'power') powers++; if (e.type === 'pickup') pickups++; if (e.type === 'kill') kw[e.w] = (kw[e.w] || 0) + 1; if (e.type === 'throw') throws++; if (e.type === 'boom') booms++; }
    }
    const simMs = performance.now() - t1;
    // check nobody ended inside geometry
    let stuckInside = 0;
    for (const p of g.players.values()) if (p.alive && !p.ride && !p.drop && g.world.collide(p.x, p.y + 0.05, p.z, 0.35, 1.7)) stuckInside++;
    console.log(`${map.id.padEnd(8)} teams=${teams} size=${g.map.size} boxes=${g.map.boxes.length} nav=${nav.N} main=${nav.main.length} (${tNav.toFixed(0)}ms) | ` +
      `gameTime=${(steps * TICK).toFixed(0)}s over=${g.over} winner=${g.winner} scores=${g.teamScores} shots=${shots} kills=${kills} powers=${powers} pickups=${pickups} insideGeom=${stuckInside} grenades=${throws} booms=${booms} killsBy=${JSON.stringify(kw)} | sim ${(simMs / (steps * TICK) * 1000 / 1000).toFixed(2)}ms per game-second`);
  }
}

// ---- streak tech: force each reward and verify it works
{
  const { STREAK_REWARDS } = await import('../src/sim/constants.js');
  const g = new Game({ mapId: 'foundry', teams: 2, killTarget: 999, botLevel: 'normal' });
  g.fillBots(5);
  for (let i = 0; i < 30; i++) g.step(TICK);
  const hero = [...g.players.values()].find(p => p.team === 0);
  const seen = {};
  const grant = kind => g.grantPower(hero, STREAK_REWARDS.find(r => r.kind === kind));
  const victim = [...g.players.values()].find(p => p.team === 1);
  Object.assign(victim, { x: hero.x + 6, z: hero.z, y: hero.y, alive: true, protectUntil: 0 });
  victim.ctrl = 'remote'; // keep it still
  grant('uav'); grant('drone'); grant('airstrike');
  g.command(hero, 'backup');
  g.cameras.push({ id: 'ctest', owner: hero.id, team: 0, x: 0, y: 1, z: 0, yaw: 0, hp: 40 });
  for (let i = 0; i < 60 * 8; i++) { g.step(TICK); for (const e of g.drainEvents()) { seen[e.type] = (seen[e.type] || 0) + 1; if (e.type === 'kill') seen['kill:' + e.w] = (seen['kill:' + e.w] || 0) + 1; if (e.type === 'shot' && e.src) seen['droneShots'] = (seen['droneShots'] || 0) + 1; } if (i === 30) seen.revealedByUav = g.revealedFor(0).size; if (i === 30) seen.ents = g.ents.map(e => e[0]).join(''); }
  hero.alive = true;
  grant('nuke');
  const before = g.teamScores[0];
  for (let i = 0; i < 60 * 11; i++) { g.step(TICK); for (const e of g.drainEvents()) seen[e.type] = (seen[e.type] || 0) + 1; }
  const enemiesAlive = [...g.players.values()].filter(p => p.team === 1 && p.alive).length;
  const ok = seen.cmd >= 1 && seen.revealedByUav > 0 && seen.jet === 1 && seen.boom >= 7 && seen.nukeboom === 1 && g.over && g.winner === 0 && enemiesAlive === 0;
  console.log(`tech test: cmds=${seen.cmd} uavRevealed=${seen.revealedByUav} ents=${seen.ents} jet=${seen.jet} booms=${seen.boom} droneShots=${seen.droneShots} airstrikeKills=${seen['kill:airstrike'] || 0} nukeKills=${g.teamScores[0] - before} over=${g.over} winner=${g.winner} => ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) process.exit(1);
}

// ---- dual wield kicks in 5 kills before the target
{
  const g = new Game({ mapId: 'neon', teams: 2, killTarget: 25, botLevel: 'normal' });
  g.fillBots(4);
  let dualAt = null, dualId = null;
  while (!g.over && g.time < 600) { g.step(TICK); for (const e of g.drainEvents()) if (e.type === 'dual' && dualAt === null) { dualAt = Math.max(...g.teamScores); dualId = e.id; } }
  const top = [...g.players.values()].sort((a, b) => b.kills - a.kills)[0];
  const ok = dualAt !== null && dualAt >= 20 && g.players.get(g.dualId).dual;
  console.log(`dual test: first dual at team score ${dualAt} (${dualId}); final holder ${g.dualId}, top fragger ${top.id} => ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) process.exit(1);
}

// ---- attack drone shoots a visible enemy (deterministic setup on open ground)
{
  const { streakReward } = await import('../src/sim/gadgets.js');
  const g = new Game({ mapId: 'foundry', teams: 2, killTarget: 999 });
  const hero = g.addPlayer({ name: 'hero', team: 0 }), foe = g.addPlayer({ name: 'foe', team: 1, ctrl: 'remote' });
  for (let i = 0; i < 20; i++) g.step(TICK);
  // find two open spots 10 m apart with a clear line of sight (map-scale independent)
  let spot = null;
  for (let i = 0; i < 2000 && !spot; i++) {
    const x = (Math.random() - 0.5) * g.world.half * 1.6, z = (Math.random() - 0.5) * g.world.half * 1.6;
    const y = g.world.groundBelow(x, 50, z), y2 = g.world.groundBelow(x + 10, 50, z);
    if (Math.abs(y - y2) > 0.1 || g.world.collide(x, y + 0.05, z) || g.world.collide(x + 10, y2 + 0.05, z) || !g.world.los(x, y + 6, z, x + 10, y2 + 1.2, z)) continue;
    spot = [x, y, z];
  }
  for (const [p, dx] of [[hero, 0], [foe, 10]]) Object.assign(p, { x: spot[0] + dx, y: spot[1], z: spot[2], vx: 0, vy: 0, vz: 0, alive: true, drop: null, onGround: true, protectUntil: 0, hp: 100 });
  hero.ctrl = 'remote';
  streakReward(g, hero, 'drone');
  let droneShots = 0;
  for (let i = 0; i < 60 * 4; i++) { g.step(TICK); for (const e of g.drainEvents()) if (e.type === 'shot' && e.src === 'drone') droneShots++; }
  const ok = droneShots > 3 && foe.hp < 100 || foe.deaths > 0;
  console.log(`drone test: shots=${droneShots} foeHp=${Math.round(foe.hp)} deaths=${foe.deaths} => ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) process.exit(1);
}
