# Cargme Grand Prix

A professional-grade 3D car racing game built on the `racetrack.glb` mountain circuit
with 4 real car models (Corvette Grand Sport, Lamborghini Terzo, Jeep Gladiator, Corvette C7).

## Play

**Option A — static (GitHub Pages):** just open `index.html` from any web server
(e.g. GitHub Pages). Everything works client-side; best laps are saved to `localStorage`.

**Option B — full stack (Node, zero dependencies):**

```bash
node server.js 8080
# open http://localhost:8080
```

Adds a persistent leaderboard API (`GET/POST /api/leaderboard`, stored in `data/leaderboard.json`).

## Controls (layout-independent — AZERTY safe)

| Action | Keys |
| --- | --- |
| Accelerate | `W` / `↑` |
| Brake / Reverse | `S` / `↓` |
| Steer | `A` `D` / `←` `→` (never inverted) |
| Handbrake drift | `Space` |
| Camera (5 views) | `C` |
| Reset car | `R` |
| Pause | `P` |
| Mute | `M` |
| Fullscreen | `F` |

Mobile: on-screen steering + gas/brake buttons appear automatically on touch devices.

## Camera positions

1. **CHASE** — classic smooth follow cam
2. **CLOSE** — tight bumper cam
3. **HOOD** — cockpit view
4. **SKY CAM** — top-down
5. **TRACKSIDE** — TV-style trackside mounts

## Features

- Real **track understanding**: the GLB circuit is baked offline into a multi-layer
  heightmap (bridges, tunnels and overhangs handled), a dense racing **centerline**
  with curvature + speed hints, checkpoint gates, minimap, and AI waypoints.
- **3 AI rivals** with pure-pursuit line following, curvature speed control and light rubber-banding.
- **Banners with readable text** — the model's existing billboard panels get sponsor
  textures, plus generated boards lining the entire circuit and a START/FINISH gantry.
- Arcade drift physics, off-track grass slowdown, wrong-way warning, auto-recovery.
- Lap timing, best-lap memory, 3-lap races, live standings, results screen.
- Synthesized engine/skid/countdown audio (no external assets, comfortable levels).
- Skippable onboarding, gameplay-first start, no `Escape` dependence — built to the
  CrazyGames quality guidelines.

## Project layout

```
index.html            game shell + HUD
css/style.css
js/config.js          tuning + car roster + sponsors
js/track.js           heightmap sampling, route, banners, gantry, gates
js/car.js             arcade physics (heading/yaw non-inverted)
js/ai.js              rival drivers
js/cameras.js         5 camera positions
js/hud.js             HUD, minimap, standings
js/audio.js           synthesized audio
js/input.js           event.code input (layout independent) + touch
js/trackdata.json     offline-baked heightmap (3 layers) + panels + route
server.js             zero-dep static server + leaderboard API
dev/map.html          track inspector used during development
racetrack.glb         circuit model (asset)
*.glb                 car models (assets)
```
