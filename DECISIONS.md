# Design decisions

Decisions made while building, with the reasoning. Anything here can be revisited.

## Platform & rendering
- **Static site, no build step.** Plain ES modules + an import map; deploys to GitHub Pages as-is.
- **Three.js WebGPU renderer by default**, WebGL2 fallback (automatic when WebGPU is unavailable; force with `?gpu=webgl`).
  On macOS both paths end up on Metal (WebGPU directly, WebGL via ANGLE's Metal backend).
- **Procedural everything.** Textures (canvas), models (low-poly boxes), sky and sounds (WebAudio synth) are
  generated in code, so there are no asset files.

## Simulation
- **Engine-independent sim** (`src/sim`) at a fixed 60 Hz tick; the renderer interpolates between ticks.
- **World = axis-aligned boxes.** Keeps collision, raycasts and bot navigation simple and fast.
- **Bot navigation**: auto-generated multi-floor 1 m grid + A*, so it works on every map without hand authoring.
- **Bots are tougher than humans** (125/150/180 HP for Normal/Hard/Insane vs 100) so they're "kinda hard to kill".
  They have reaction delay, aim error that shrinks while tracking, strafe and jump, retreat to cover when low, seek health and weapons.
- **Friendly fire off.** Health regenerates after 5 s without damage. 2 s spawn protection, removed when you fire.

## Controls (chosen to be easiest for players)
- P1 / online: WASD + mouse. Right-click or E **toggles** aim (works on trackpads; holding also works). Shift (hold) or C (toggle) crouches.
- P2 (split-screen): arrows move/turn, Enter fire, Right Shift jump, / switch gun. **Automatic reload** and **vertical aim assist**
  so keyboard-only aiming is playable. Gamepads supported for both.
- Split-screen is side-by-side (P1 left, P2 right), matching where each player sits at the keyboard.

## Online multiplayer
- **Vanilla WebRTC, no libraries, no signaling/peering servers.** Players swap two compressed codes (JOIN, then REPLY)
  as one-click links (Share button → iMessage/AirDrop/etc). Clicking a link delivers it to the already-open game tab
  (BroadcastChannel). Codes are kept short (~100 chars): flags + 32-byte DTLS fingerprint + LAN, public IPv4 and public IPv6 addresses.
  They carry only flags + the 32-byte DTLS fingerprint + ≤2 addresses. ICE credentials are *derived from the fingerprint*
  (set via SDP before setLocalDescription) so they aren't sent; replies omit the host's LAN address (it's learned
  peer-reflexively from the joiner's checks). The fingerprint is the security floor. A 5-letter room code would need
  a rendezvous server. No third party ever sees game traffic.
- **Host keeps running in background tabs** via a Web Worker timer, so alt-tabbing (or clicking a join link) never freezes the match.
- **Star topology, host-authoritative.** The host's browser runs the match (including bots) and relays state to all players.
  If the host leaves, the match ends.
- **Client-side prediction for your own movement/shooting**; the host resolves damage with ~lag compensation.
  Clients are trusted for their own position (fine among friends; not cheat-proof).
- **STUN on by default** (Google/Cloudflare). It only reveals your public IP/port to that server, never game data.
  Turn it off for LAN-only play with zero external contact.
- **Optional TURN relay** (your own server) for strict networks where direct connections fail
  (some school/office Wi-Fi, mobile hotspots). Without TURN, roughly 10–20% of network combinations can't connect directly.
- Earlier iterations used PeerJS, then public MQTT brokers for room codes; both were removed in favour of zero external peering dependencies.

## Persistence
- **Leaderboard is per-browser (localStorage).** A shared global leaderboard would need a server.
