import * as THREE from 'three';
import type { BiomePrint } from '../core/types';
import { mulberry32 } from '../core/rng';
import { getActivePrint, PRINT_FLAG, roleRecipe } from '../render/recipes';
import type { CarRig } from './carModel';
import type { CarPose } from './pose';
import { QuadRing } from './ringBuffer';

export interface CarEffects {
  object: THREE.Group;
  update(pose: CarPose, rig: CarRig, dt: number): void;
  /**
   * A ground burst of dust at a world point, in metres, e.g. where a prop was smashed.
   * Reuses the dust pool, so it allocates nothing and ages like any other puff.
   */
  burst(x: number, z: number, count: number, strength: number): void;
}

const MAX_DUST = 600;
/** One burst is punctuation, not a dust storm; it must never crowd out the trail. */
export const BURST_PUFF_CAP = 16;
const SKID_SEGMENTS = 1600;
const SKID_LIFE = 4.5;
const SKID_SPACING = 0.45;
const SKID_HALF_WIDTH = 0.16;

/**
 * Dust and skids write the cel contract themselves: recipe id in R, shade step in G,
 * role flags in B. Dust is a paper-cored Ben-Day puff with a key rim that fades by
 * stepping down recipes; a skid is a solid key brush stroke that swells from a fine
 * point and thins in stepped thirds as it ages. Neither is alpha-blended into grey.
 */
const DUST_VERT = /* glsl */ `
attribute float aAge;
varying float vAge;
varying vec2 vViewRel;
void main() {
  vec4 centreView = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float scale = max(1e-4, length(instanceMatrix[0].xyz));
  // Orthographic view space is screen-aligned, so this is the radial coordinate of
  // the puff in its own radius: 0 at the centre, 1 at the silhouette.
  vViewRel = (mv.xy - centreView.xy) / scale;
  vAge = aAge;
}`;

const DUST_FRAG = /* glsl */ `
uniform float uDustRecipe;
uniform float uDustFadeRecipe;
uniform float uPaperRecipe;
uniform float uFlags;
varying float vAge;
varying vec2 vViewRel;
void main() {
  // The last fade step is gone rather than paper: a paper-only puff reads as a hole.
  if (vAge >= 0.8) discard;
  float r = length(vViewRel);
  if (r > 1.0) discard;

  // Paper core: the puff is a ring of ink, not a solid blob.
  float recipe = r < 0.44 ? uPaperRecipe : (vAge < 0.45 ? uDustRecipe : uDustFadeRecipe);
  float flags = uFlags;
  if (r > 0.9) flags += 16.0; // key rim
  gl_FragColor = vec4(recipe / 255.0, 0.0, flags / 255.0, 1.0);
}`;

const SKID_VERT = /* glsl */ `
attribute float aBirth;
attribute float aDark;
attribute float aAcross;
varying float vBirth;
varying float vDark;
varying float vAcross;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vBirth = aBirth;
  vDark = aDark;
  vAcross = aAcross;
}`;

const SKID_FRAG = /* glsl */ `
uniform float uTime;
uniform float uLife;
uniform float uFlags;
varying float vBirth;
varying float vDark;
varying float vAcross;
void main() {
  float fade = 1.0 - (uTime - vBirth) / uLife;
  if (fade <= 0.0) discard;
  // Stepped fade: the stroke narrows in thirds instead of greying out.
  float life = fade > 0.66 ? 1.0 : (fade > 0.33 ? 0.6 : 0.3);
  float width = mix(0.5, 1.0, clamp(vDark, 0.0, 1.0)) * life;
  if (abs(vAcross) > width) discard;
  gl_FragColor = vec4(0.0, 0.0, (uFlags + 16.0) / 255.0, 1.0);
}`;

interface Strip {
  left: THREE.Vector3;
  right: THREE.Vector3;
  width: number;
  has: boolean;
}

export function createCarEffects(
  heightAt: (x: number, z: number) => number,
  print: BiomePrint = getActivePrint(),
): CarEffects {
  const rng = mulberry32(0x51ca7);
  const object = new THREE.Group();
  object.name = 'car-effects';

  const dustRecipe = roleRecipe(print, 'dust');
  const dustFadeRecipe = roleRecipe(print, 'dustFade');

  const dustPos = new Float32Array(MAX_DUST * 3);
  const dustVel = new Float32Array(MAX_DUST * 3);
  const dustAge = new Float32Array(MAX_DUST);
  const dustLife = new Float32Array(MAX_DUST);
  const dustSize = new Float32Array(MAX_DUST);
  const dustAgeT = new Float32Array(MAX_DUST);
  let dustCursor = 0;
  let dustAcc = 0;

  const dustGeo = new THREE.IcosahedronGeometry(1, 0);
  dustGeo.computeVertexNormals();
  const dustMat = new THREE.ShaderMaterial({
    uniforms: {
      uDustRecipe: { value: dustRecipe },
      uDustFadeRecipe: { value: dustFadeRecipe },
      uPaperRecipe: { value: roleRecipe(print, 'paper') },
      uFlags: { value: PRINT_FLAG.DUST },
    },
    vertexShader: DUST_VERT,
    fragmentShader: DUST_FRAG,
    depthWrite: false,
  });
  const dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, MAX_DUST);
  dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const dustAgeAttr = new THREE.InstancedBufferAttribute(dustAgeT, 1).setUsage(
    THREE.DynamicDrawUsage,
  );
  dustMesh.geometry.setAttribute('aAge', dustAgeAttr);
  dustMesh.count = 0;
  dustMesh.frustumCulled = false;
  dustMesh.castShadow = false;
  object.add(dustMesh);

  const ring = new QuadRing(SKID_SEGMENTS);
  const skidGeo = new THREE.BufferGeometry();
  const skidPos = new THREE.BufferAttribute(ring.positions, 3);
  skidPos.setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute('position', skidPos);
  const skidBirth = new THREE.BufferAttribute(ring.birth, 1);
  skidBirth.setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute('aBirth', skidBirth);
  const skidDark = new THREE.BufferAttribute(ring.dark, 1);
  skidDark.setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute('aDark', skidDark);
  const across = new Float32Array(SKID_SEGMENTS * 4);
  for (let i = 0; i < SKID_SEGMENTS; i++) across.set([-1, 1, 1, -1], i * 4);
  skidGeo.setAttribute('aAcross', new THREE.BufferAttribute(across, 1));
  skidGeo.setIndex(new THREE.BufferAttribute(ring.indices, 1));
  const skidMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uLife: { value: SKID_LIFE },
      uFlags: { value: PRINT_FLAG.SKID },
    },
    vertexShader: SKID_VERT,
    fragmentShader: SKID_FRAG,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
  });
  const skidMesh = new THREE.Mesh(skidGeo, skidMat);
  skidMesh.frustumCulled = false;
  skidMesh.castShadow = false;
  object.add(skidMesh);

  const strips: Strip[] = [0, 1, 2, 3].map(() => ({
    left: new THREE.Vector3(),
    right: new THREE.Vector3(),
    width: SKID_HALF_WIDTH,
    has: false,
  }));
  const contacts = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  const matrix = new THREE.Matrix4();
  const quad = new Float32Array(12);
  let time = 0;

  function spawnDust(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
  ): void {
    const i = dustCursor;
    dustCursor = (dustCursor + 1) % MAX_DUST;
    dustPos[i * 3] = x;
    dustPos[i * 3 + 1] = y;
    dustPos[i * 3 + 2] = z;
    dustVel[i * 3] = vx;
    dustVel[i * 3 + 1] = vy;
    dustVel[i * 3 + 2] = vz;
    dustAge[i] = 0;
    dustLife[i] = 0.5 + rng() * 0.7;
    dustSize[i] = size * (0.6 + rng() * 0.6);
  }

  function burst(x: number, z: number, count: number, strength: number): void {
    const puffs = Math.min(BURST_PUFF_CAP, Math.max(0, Math.floor(count)));
    if (puffs === 0) return;
    const y = heightAt(x, z) + 0.12;
    // A prop smashed at speed throws its dust further than a slow nudge.
    const kick = Math.min(1.6, 0.6 + Math.max(0, strength) / 14);
    for (let k = 0; k < puffs; k++) {
      const a = (k / puffs) * Math.PI * 2 + rng() * 0.9;
      const r = (0.9 + rng() * 1.5) * kick;
      spawnDust(
        x + Math.cos(a) * 0.25,
        y + rng() * 0.18,
        z + Math.sin(a) * 0.25,
        Math.cos(a) * r,
        (1 + rng() * 1.4) * kick,
        Math.sin(a) * r,
        (0.28 + rng() * 0.2) * (0.8 + kick * 0.3),
      );
    }
  }

  function updateDust(dt: number): void {
    const drag = Math.exp(-dt * 1.6);
    let n = 0;
    for (let i = 0; i < MAX_DUST; i++) {
      if (dustAge[i] >= dustLife[i]) continue;
      dustAge[i] += dt;
      dustPos[i * 3] += dustVel[i * 3] * dt;
      dustPos[i * 3 + 1] += dustVel[i * 3 + 1] * dt;
      dustPos[i * 3 + 2] += dustVel[i * 3 + 2] * dt;
      dustVel[i * 3] *= drag;
      dustVel[i * 3 + 2] *= drag;
      dustVel[i * 3 + 1] = dustVel[i * 3 + 1] * drag + 1.5 * dt;
      if (dustAge[i] >= dustLife[i]) continue;
      const t = dustAge[i] / dustLife[i];
      const s = dustSize[i] * (0.7 + 1.6 * t);
      matrix.makeScale(s, s, s);
      matrix.setPosition(
        dustPos[i * 3],
        dustPos[i * 3 + 1],
        dustPos[i * 3 + 2],
      );
      dustMesh.setMatrixAt(n, matrix);
      dustAgeT[n] = Math.min(0.999, t);
      n++;
    }
    dustMesh.count = n;
    if (n > 0) {
      dustMesh.instanceMatrix.addUpdateRange(0, n * 16);
      dustMesh.instanceMatrix.needsUpdate = true;
      dustAgeAttr.addUpdateRange(0, n);
      dustAgeAttr.needsUpdate = true;
    }
  }

  function updateSkids(pose: CarPose): void {
    if (pose.airborne) {
      for (const strip of strips) strip.has = false;
      return;
    }
    const dark = Math.min(1, 0.3 + 0.75 * pose.slip);
    let wrote = false;
    for (let i = 0; i < 4; i++) {
      if (i < 2 && pose.slip < 0.5) {
        strips[i].has = false;
        continue;
      }
      const c = contacts[i];
      const y = heightAt(c.x, c.z) + 0.04;
      const strip = strips[i];
      if (!strip.has) {
        // A stroke starts as a fine brush point and swells over the first metre.
        strip.width = SKID_HALF_WIDTH * 0.3;
        const rx = -Math.cos(pose.heading) * strip.width;
        const rz = Math.sin(pose.heading) * strip.width;
        strip.left.set(c.x - rx, y, c.z - rz);
        strip.right.set(c.x + rx, y, c.z + rz);
        strip.has = true;
        continue;
      }
      const dx = c.x - (strip.left.x + strip.right.x) / 2;
      const dz = c.z - (strip.left.z + strip.right.z) / 2;
      const len = Math.hypot(dx, dz);
      if (len < SKID_SPACING) continue;
      if (len > 3) {
        strip.has = false;
        continue;
      }
      strip.width = Math.min(SKID_HALF_WIDTH, strip.width + len * 0.42);
      const rx = (-dz / len) * strip.width;
      const rz = (dx / len) * strip.width;
      const clx = c.x - rx;
      const clz = c.z - rz;
      const crx = c.x + rx;
      const crz = c.z + rz;
      quad[0] = strip.left.x;
      quad[1] = strip.left.y;
      quad[2] = strip.left.z;
      quad[3] = strip.right.x;
      quad[4] = strip.right.y;
      quad[5] = strip.right.z;
      quad[6] = crx;
      quad[7] = y;
      quad[8] = crz;
      quad[9] = clx;
      quad[10] = y;
      quad[11] = clz;
      const slot = ring.writeQuad(quad, time, i < 2 ? dark * 0.7 : dark);
      skidPos.addUpdateRange(slot * 12, 12);
      skidBirth.addUpdateRange(slot * 4, 4);
      skidDark.addUpdateRange(slot * 4, 4);
      wrote = true;
      strip.left.set(clx, y, clz);
      strip.right.set(crx, y, crz);
    }
    if (wrote) {
      skidPos.needsUpdate = true;
      skidBirth.needsUpdate = true;
      skidDark.needsUpdate = true;
    }
  }

  return {
    object,
    burst,
    update(pose: CarPose, rig: CarRig, dt: number): void {
      time += dt;
      rig.wheelContacts(contacts);
      const heading = pose.heading;
      const backX = -Math.sin(heading);
      const backZ = -Math.cos(heading);
      const rightX = -Math.cos(heading);
      const rightZ = Math.sin(heading);

      if (!pose.airborne) {
        dustAcc += pose.speed * (0.3 + pose.slip) * 3.2 * dt;
        const budget = Math.min(24, Math.floor(dustAcc));
        dustAcc -= budget;
        for (let k = 0; k < budget; k++) {
          const i = k % 2 === 0 ? 2 : 3;
          const c = contacts[i];
          const spread = (rng() - 0.5) * 1.8;
          spawnDust(
            c.x + backX * 0.2 + rightX * spread * 0.4,
            c.y + 0.12 + rng() * 0.1,
            c.z + backZ * 0.2 + rightZ * spread * 0.4,
            backX * (1.5 + rng() * 2) + rightX * spread,
            0.7 + rng() * 1.4,
            backZ * (1.5 + rng() * 2) + rightZ * spread,
            0.42 + rng() * 0.3,
          );
        }
        if (pose.justLanded) {
          // Scale the burst with the vertical speed carried into the landing, so a big
          // jump reads as a big hit and a small one does not out-dust it.
          const hit = Math.max(0.4, Math.min(2.6, pose.impact / 6));
          const puffs = Math.round(10 * hit);
          for (let i = 0; i < 4; i++) {
            const c = contacts[i];
            for (let k = 0; k < puffs; k++) {
              const a = rng() * Math.PI * 2;
              const r = (1.2 + rng() * 2.6) * hit;
              spawnDust(
                c.x,
                c.y + 0.1,
                c.z,
                Math.cos(a) * r,
                (1.3 + rng() * 2) * hit,
                Math.sin(a) * r,
                (0.3 + rng() * 0.25) * (0.8 + hit * 0.35),
              );
            }
          }
        }
      }

      updateDust(dt);
      updateSkids(pose);
      skidMat.uniforms.uTime.value = time;
    },
  };
}
