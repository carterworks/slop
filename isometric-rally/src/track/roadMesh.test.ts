import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { biomes } from '../world/biomes';
import { createTrack } from './track';
import { createGround } from './ground';
import { buildRoadMesh } from './roadMesh';

describe('road deck depth bias', () => {
  it('uses a units-only polygon offset so the contact shadow still passes', () => {
    const biome = biomes.forest;
    const track = createTrack(biome.track);
    const ground = createGround(biome.terrain, track);
    const road = buildRoadMesh(biome, track, ground);
    const mesh = road.children[0] as THREE.Mesh;
    const material = mesh.material as THREE.Material;
    expect(material.polygonOffset).toBe(true);
    expect(Math.abs(material.polygonOffsetFactor)).toBeLessThanOrEqual(0.5);
    expect(material.polygonOffsetUnits).toBeLessThan(0);
  });
});
