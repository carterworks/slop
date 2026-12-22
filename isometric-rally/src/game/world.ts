import * as THREE from 'three';
import type { Biome, Track, TrackQuery } from '../core/types';
import { createTrack } from '../track/track';
import { createGround, type Ground } from '../track/ground';
import { buildTerrainMesh, createTerrainHeightAt } from '../track/terrainMesh';
import { buildRoadMesh } from '../track/roadMesh';
import { propContext, colliderSink } from '../world/propContext';
import { buildColliderGrid, type ColliderGrid } from '../world/colliders';
const SHADOW_EXTENT = 48;
const SHADOW_MAP = 1024;

export interface World {
  biome: Biome;
  track: Track;
  ground: Ground;
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  /** Height of the surface the car actually drives on: the road deck on-road, drawn terrain off-road. */
  surfaceHeightAt(x: number, z: number): number;
  /** Height of the terrain mesh actually drawn at (x, z); the surface query uses it off-road. */
  terrainHeightAt(x: number, z: number): number;
  /** Keeps the shadow frustum centred on the action, snapped to shadow texels. */
  updateSun(focus: THREE.Vector3): void;
  /** Prop obstacles for the player, built once with the scenery. */
  colliders: ColliderGrid;
  /** Brings every smashed prop back (map rebuild / restart). */
  resetSmashed(): void;
  dispose(): void;
}

export function buildWorld(biome: Biome): World {
  const track = createTrack(biome.track);
  const ground = createGround(biome.terrain, track);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(biome.fog.color);
  // No scene fog: the orthographic camera's visible depth range is only ~±18 m, so
  // three's view-space fog barely fires, and when it does it smears a pale wash over the
  // print. The print pass steps distant terrain down one grid level instead.
  scene.fog = null;
  scene.add(new THREE.HemisphereLight(biome.hemi.sky, biome.hemi.ground, biome.hemi.intensity));

  // Soft fill from the fixed camera side: the hero car's camera-facing faces are
  // otherwise in shadow, and a directional fill costs nothing extra (no shadow pass).
  const fill = new THREE.DirectionalLight(0xcfe0e6, 0.16);
  fill.position.set(0.63, 0.45, 0.63);
  scene.add(fill);

  const sun = new THREE.DirectionalLight(biome.sun.color, biome.sun.intensity);
  const sunDir = new THREE.Vector3(...biome.sun.direction).normalize();
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  const sc = sun.shadow.camera;
  sc.left = -SHADOW_EXTENT;
  sc.right = SHADOW_EXTENT;
  sc.top = SHADOW_EXTENT;
  sc.bottom = -SHADOW_EXTENT;
  sc.near = 1;
  sc.far = 260;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  scene.add(buildTerrainMesh(biome, ground, track));
  const road = buildRoadMesh(biome, track, ground);
  scene.add(road);
  // The prop pass uses the drawn terrain surface, exactly as the prop tests do.
  const props = propContext(biome, track, ground);
  scene.add(biome.buildProps(props));
  const colliders = buildColliderGrid(colliderSink(props)?.list ?? []);

  const texel = (SHADOW_EXTENT * 2) / SHADOW_MAP;
  // Shadow texels are laid out on the light camera's own right/up axes, so snapping in
  // world X/Z lets the map crawl by fractions of a texel as the car moves. Build the
  // light basis once from the same up vector three's lookAt uses.
  const lightRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
  const lightUp = new THREE.Vector3().crossVectors(sunDir, lightRight).normalize();
  const snapped = new THREE.Vector3();
  // Warm from the terrain build above, so this reuses the same lattice.
  const terrainHeightAt = createTerrainHeightAt(ground, track);
  // surfaceHeightAt runs once a frame (contact blob) and per skid contact, so keep one
  // query object alive rather than allocating a TrackQuery per call.
  const surfaceQuery: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  return {
    biome,
    track,
    ground,
    scene,
    sun,
    terrainHeightAt,
    colliders,
    resetSmashed() {
      colliders.reset();
    },
    surfaceHeightAt(x, z) {
      // The road ribbon sits above the carved terrain, so the car has to follow the
      // deck or its wheels sink into the road surface.
      const q = track.nearestInto(x, z, surfaceQuery);
      // Off-road the ink blob has to sit on the ground that is actually drawn, not the
      // analytic carve the terrain mesh only approximates.
      return q.dist <= q.width / 2 ? q.roadY + 0.02 : terrainHeightAt(x, z);
    },
    updateSun(focus) {
      const r = Math.round(focus.dot(lightRight) / texel) * texel;
      const u = Math.round(focus.dot(lightUp) / texel) * texel;
      snapped
        .copy(lightRight)
        .multiplyScalar(r)
        .addScaledVector(lightUp, u)
        .addScaledVector(sunDir, focus.dot(sunDir));
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(sunDir, 120);
      sun.target.updateMatrixWorld();
    },
    dispose() {
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        // InstancedMesh owns instanceMatrix/instanceColor buffers that the geometry and
        // material dispose paths never touch.
        if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      sun.shadow.map?.dispose();
    },
  };
}
