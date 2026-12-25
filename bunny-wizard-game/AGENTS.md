# bunny-wizard-game

- `src/world/` and `src/game/` never import Three.js or touch the page, so tests run the whole game in Node.
- All shaders share the uniforms in `src/render/shared.ts`. Build lit things with `litMaterial()`, which also
  makes the shadow-map version. Fog is a raymarched pass over everything, so materials never fog themselves.
- The world is generated from fixed seeds. Never use `Math.random` in `world/` or `game/`.
- Judge rendering changes by looking at pictures, not by reasoning about shaders.
