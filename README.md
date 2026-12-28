# Arena Strike

A browser team-deathmatch FPS. **Play: https://ulgut.github.io/arena-strike**

- 3 large maps with high ground, pits, tunnels, rooftops and cover (Foundry, Canyon Ruins, Neon District)
- 2 or 4 teams, first team to 25 kills wins (configurable)
- Bots that fill empty slots (Normal / Hard / Insane). They strafe, jump, retreat to heal and path across floors
- 5 guns (rifle, pistol, SMG, shotgun, sniper), aim down sights, real sniper scope, crouch, reload animations
- Kill-streak rewards: speed, damage, overshield, rapid fire, juggernaut
- **Split-screen**: 2 players on one computer (P1 WASD + mouse, P2 arrows + Enter + Right Shift, gamepads too)
- **Online**: 1 player per computer over vanilla WebRTC. No servers and no libraries; players swap a join code and a reply code
- Teammate-only minimap, kill feed, scoreboard (Tab), all-time leaderboard (stored in your browser)
- WebGPU renderer (Three.js) with automatic WebGL2 fallback (`?gpu=webgl` to force)

## Run locally

It's a static site (no build step):

```sh
npm run serve        # python3 -m http.server 8765
open http://localhost:8765
```

`npm test` runs headless bots-only matches on every map.

## Layout

```
index.html, css/          UI
src/sim/                  engine-independent simulation (also runs in Node for tests)
  maps.js nav.js bot.js game.js movement.js weapons.js world.js
src/client/               Three.js renderer, models, HUD, input, audio, leaderboard
src/net/                  WebRTC transport, host session, client session, lobby UI
vendor/                   three.js (WebGPU + WebGL builds)
```

See [DECISIONS.md](DECISIONS.md) for design decisions.
