# Roundabout trainer

A first-person Three.js trainer for building the Mirror → Signal → Position → Speed → Look habit on UK roundabouts.

You're given a destination. Read the map-type direction sign on the approach to work out which exit you need, then do the right checks at the right time. The car follows the road itself. You control speed, lanes, mirror glances and indicators.

## Running

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # typecheck + production build in dist/
```

## Controls

| Key | Action |
| --- | --- |
| ↑ / ↓ | Raise / lower set speed (tap for 5 mph steps, hold to sweep) |
| ← / → | Change lane. In the left lane, ← means "take the next exit" (on the final approach: the 1st exit) |
| A / S / D | Glance at the left / centre / right mirror (hold to keep looking) |
| Q / E | Signal left / right (press again to cancel) |
| P or Esc | Pause, see session stats, change graphics quality |
| F | Show frame rate, render resolution and draw calls |
| H | Hide the key legend |

## What's graded

Lane choice follows the "12 o'clock rule": exits up to 12 o'clock use the left lane, anything past 12 uses the right lane.

| | Approach | On the roundabout |
| --- | --- | --- |
| **Left** (before ~10:30) | Centre + left mirror, then signal left by 40 m, left lane | Keep signalling left, left mirror before leaving |
| **Ahead** (~12 o'clock) | Centre mirror, no signal, left lane | After passing the exit before yours: centre + left mirror, signal left, left mirror, exit |
| **Right** (past 12) | Centre + right mirror, signal right by 40 m, right mirror, move to right lane before the solid line | Keep signalling right until passing the exit before yours, then mirrors, signal left, left mirror, move left, exit |

It also checks:

- Mirrors count only if you glance at them, and only within a few seconds before the signal or lane change.
- Every lane change needs a mirror check and a signal. Moving into an occupied lane is a fault.
- Give way to traffic from the right. Entry speed must be under 20 mph, and speed on the roundabout under about 28 mph.
- Signalling too early, too late or the wrong way is a fault. So is taking the wrong exit. Missing your exit just means going round again.
- Long vehicles (Highway Code rule 187). Lorries and buses straddle both lanes on the roundabout, their trailers cut across the island's overrun apron, and they may approach in the left lane while signalling right. Sitting alongside one on the roundabout, following too closely or pulling out in front of one is a fault.

**Coach mode** shows the next step and a live checklist. **Test mode** only shows faults as they happen, plus a debrief after each roundabout.

## Performance

Rendering cost scales with pixels, so the resolution is capped per graphics mode (pause menu, saved per browser):

- **Auto** (default) renders at native resolution, up to 4K. If frames are being missed, it lowers the resolution, then raises it again when there's headroom.
- **High** renders at native resolution, up to 4K.
- **Performance** caps at about 1600×900 and updates the mirrors less often (side mirrors take turns unless you're glancing at one).

Vehicles and roundabout scenery are merged into a few meshes each, so a busy scene is about 120–280 draw calls per frame across the main view, mirrors and shadows.

## Code map

- `src/config.ts`: road geometry and grading thresholds
- `src/roundabout.ts`: random layouts, exit categories
- `src/roadBuilder.ts`, `src/signs.ts`: geometry, markings, signs (canvas textures), trees
- `src/vehicle.ts`: shared path-follower (approach → entry curve → ring → exit curve)
- `src/player.ts`, `src/cockpit.ts`: player car, head glances, render-to-texture mirrors
- `src/traffic.ts`: AI traffic (give way with patience, following, lane use, indicators, long-vehicle behaviour)
- `src/carModel.ts`: car, articulated lorry and bus models
- `src/grader.ts`: the procedure rules, fault messages and coach prompts
- `src/main.ts`: game loop, input and roundabout sequencing
- `src/quality.ts`: graphics modes and dynamic resolution

In dev builds the game is exposed as `window.game`, and `game.timeScale` speeds up the simulation.
