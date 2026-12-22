import * as THREE from 'three';
import type { PrintRoleName } from '../core/types';
import { getActivePrint, PRINT_FLAG, roleFlags, roleRecipe } from './recipes';
import { BAYER_GLSL } from './printShader';

/**
 * Shared uniforms for the occlusion cut-out. The subject (the car) is punched out of any
 * occluder material that sits between it and the camera with an ordered (Bayer) dither
 * evaluated in render-target pixels, so the holes stay crisp at pixel-art resolution.
 * What survives carries the occluder role flag; the print pass turns those pixels into
 * the K-screen x-ray disc, heavy rim and 1.3R echo ring.
 */
export const occlusionUniforms = {
  uOccCenter: { value: new THREE.Vector2(-9999, -9999) },
  /** View-space distance (metres, positive) from the camera to the subject. */
  uOccDepth: { value: 0 },
  /** Disc radius projected into target pixels; 2.9 m at the default view. */
  uOccRadius: { value: 22 },
  /** 0..1 dither strength; eased over ~150 ms when toggled so the hole does not pop. */
  uOccStrength: { value: 1 },
  /** Fraction of pixels removed at the centre of the hole. */
  uOccMax: { value: 0.6 },
};

let gradientMap: THREE.DataTexture | null = null;

function toonGradient(): THREE.DataTexture {
  if (gradientMap) return gradientMap;
  const steps = new Uint8Array([128, 184, 224, 255]);
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  gradientMap = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  gradientMap.minFilter = THREE.NearestFilter;
  gradientMap.magFilter = THREE.NearestFilter;
  gradientMap.generateMipmaps = false;
  gradientMap.needsUpdate = true;
  return gradientMap;
}

export interface ToonOptions {
  /** Explicit recipe id; wins over `role`. */
  recipe?: number;
  /** Named slot in the biome print table; also sets the material's role flags. */
  role?: PrintRoleName;
  /**
   * Read the geometry's `aRecipe`/`aStepBias` attributes instead of a uniform. Props,
   * terrain and the road author those once on the CPU; nothing is matched per fragment.
   */
  vertexColors?: boolean;
  side?: THREE.Side;
  /**
   * Make this material dither away when it hides the car. `bias` is how many metres
   * in front of the car a fragment must be before it is dithered, so a prop's own base
   * stays solid at the car's depth.
   */
  occluder?: { bias: number };
}

/**
 * The sun direction in the fixed camera's view space. Every material writes the shade
 * step derived from this term into the cel target's green channel; the print pass turns
 * that step into the recipe's ladder (and the shadow map pushes it one step darker).
 */
export const toonSunView = { value: new THREE.Vector3(0.4, 0.8, 0.4) };

export function setToonSun(v: THREE.Vector3): void {
  toonSunView.value.copy(v);
}

export const OCCLUDER_GLSL = /* glsl */ `
varying float vOccViewZ;
uniform vec2 uOccCenter;
uniform float uOccDepth;
uniform float uOccRadius;
uniform float uOccStrength;
uniform float uOccMax;
uniform float uOccBias;
${BAYER_GLSL}
/** Slightly taller than wide so the cut-out reads as a circle in the 2:1 dimetric view. */
float occRadius(vec2 frag) {
  return length((frag - uOccCenter) * vec2(1.0, 1.2));
}
/** How much this fragment is in front of the car, 0..1, matching the dither fade. */
float occFront(float viewZ) {
  return clamp((uOccDepth - viewZ - uOccBias) * 0.6, 0.0, 1.0) * uOccStrength;
}
`;

const OCCLUDER_DISCARD = /* glsl */ `
{
  float r = occRadius(gl_FragCoord.xy);
  if (r < uOccRadius) {
    float t = 1.0 - smoothstep(uOccRadius * 0.6, uOccRadius, r);
    t *= occFront(vOccViewZ) * uOccMax;
    if (bayer4(gl_FragCoord.xy) < t) discard;
  }
}
`;

const OCCLUDER_FLAG = /* glsl */ `
{
  float r = occRadius(gl_FragCoord.xy);
  if (r / uOccRadius < 1.4 && occFront(vOccViewZ) > 0.0) printFlags += 32.0;
}
`;

const STEP_FROM_NDL = /* glsl */ `
float printStepFromNDL(float ndl) {
  float t = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  // Steps 0-2 only: a broad slope can never reach the deepest slot. That one is
  // reserved for the shadow-map term below (true cast shadow), so large faces stay
  // in the lit/mid recipes and the frame does not break into dark patches.
  if (t < 0.34) return 2.0;
  if (t < 0.66) return 1.0;
  return 0.0;
}
`;

interface PrintUniforms {
  recipe: { value: number };
  flags: { value: number };
}

interface PrintMaterialData {
  printUniforms?: PrintUniforms;
  printRole?: PrintRoleName;
}

const materialData = (mat: THREE.Material): PrintMaterialData => mat.userData as PrintMaterialData;

export function toonMaterial(opts: ToonOptions = {}): THREE.MeshToonMaterial {
  const print = getActivePrint();
  // Vertex materials read `aRecipe`, so a role only contributes its flag there and a
  // uniform recipe is needed only for role-uniform meshes (the car, the road).
  const recipe =
    opts.recipe !== undefined
      ? opts.recipe
      : opts.role && !opts.vertexColors
        ? roleRecipe(print, opts.role)
        : 0;
  const mat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    side: opts.side ?? THREE.FrontSide,
    gradientMap: toonGradient(),
  });
  patchToon(mat, {
    recipe,
    flags: opts.role ? roleFlags(opts.role) : 0,
    vertex: opts.vertexColors ?? false,
    role: opts.role,
    bias: opts.occluder?.bias,
  });
  return mat;
}

interface PatchOptions {
  recipe: number;
  flags: number;
  vertex: boolean;
  role?: PrintRoleName;
  bias?: number;
}

function patchToon(mat: THREE.MeshToonMaterial, opts: PatchOptions): void {
  const occ = opts.bias !== undefined;
  const biasUniform = occ ? { value: opts.bias! } : null;
  const uRecipe = { value: opts.recipe };
  const uFlags = { value: opts.flags };
  materialData(mat).printUniforms = { recipe: uRecipe, flags: uFlags };
  materialData(mat).printRole = opts.role;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uToonSunView = toonSunView;
    shader.uniforms.uRecipe = uRecipe;
    shader.uniforms.uPrintFlags = uFlags;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vToonNDL;
// Recipe ids are table indices: interpolating two terrain corners would invent
// whatever recipe sits between them in the table.
flat varying float vRecipe;
flat varying float vStepBias;
${occ ? 'varying float vOccViewZ;' : ''}
uniform vec3 uToonSunView;
#ifdef PRINT_VERTEX_RECIPE
attribute float aRecipe;
attribute float aStepBias;
#else
uniform float uRecipe;
#endif`,
      )
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
#ifdef PRINT_VERTEX_RECIPE
vToonNDL = dot(normalize(transformedNormal), uToonSunView);
vRecipe = aRecipe;
vStepBias = aStepBias;
#else
vToonNDL = dot(normalize(transformedNormal), uToonSunView);
vRecipe = uRecipe;
vStepBias = 0.0;
#endif`,
      );
    if (biasUniform) {
      Object.assign(shader.uniforms, occlusionUniforms, { uOccBias: biasUniform });
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvOccViewZ = -mvPosition.z;',
      );
    }

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vToonNDL;
flat varying float vRecipe;
flat varying float vStepBias;
uniform float uPrintFlags;
${STEP_FROM_NDL}
${occ ? OCCLUDER_GLSL : ''}`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\n${occ ? OCCLUDER_DISCARD : ''}`,
      )
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
{
  float printStep = clamp(printStepFromNDL(vToonNDL) + vStepBias, 0.0, 3.0);
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  float printShadow = getShadow(
    directionalShadowMap[0],
    directionalLightShadows[0].shadowMapSize,
    directionalLightShadows[0].shadowIntensity,
    directionalLightShadows[0].shadowBias,
    directionalLightShadows[0].shadowRadius,
    vDirectionalShadowCoord[0]
  );
  if (printShadow < 0.5) printStep = min(3.0, printStep + 1.0);
#endif
  float printFlags = uPrintFlags;
  ${occ ? OCCLUDER_FLAG : ''}
  gl_FragColor = vec4(
    floor(vRecipe + 0.5) / 255.0,
    printStep / 3.0,
    printFlags / 255.0,
    1.0
  );
}`,
      );
  };
  mat.defines = { ...(mat.defines ?? {}), ...(opts.vertex ? { PRINT_VERTEX_RECIPE: '' } : {}) };
  mat.customProgramCacheKey = () => `print-toon-${opts.vertex ? 'v' : 'u'}-${occ ? 'o' : 'n'}`;
}

const _normal = new THREE.Vector3();

/** Replaces the flat terrain normals with area-weighted vertex normals, once. */
function replaceTerrainNormals(geometry: THREE.BufferGeometry, object: THREE.Object3D): void {
  const normal = geometry.getAttribute('normal');
  if (!normal) return;
  const smooth = new Float32Array(normal.count * 3);
  smoothTerrainNormals(geometry, object, smooth);
  geometry.setAttribute('normal', new THREE.BufferAttribute(smooth, 3));
}

/**
 * Final pass over a built scene. Recipes are authored by the builders now, so this
 * only smooths the terrain grid's normals and tags its material with the TERRAIN flag
 * (the depth/edge and far-step rules read it). Doing it eagerly avoids adding vertex
 * attributes from `onBeforeRender`, which three's VAO cache can miss.
 */
export function preparePrintRoot(root: THREE.Object3D): void {
  const terrainMaterials = new WeakSet<THREE.Material>();
  root.traverse((object) => {
    if (object.name !== 'terrain-tile') return;
    const mesh = object as THREE.Mesh;
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const mat of materials) {
      if (!materialData(mat).printUniforms) continue;
      if (!terrainMaterials.has(mat)) {
        terrainMaterials.add(mat);
        materialData(mat).printUniforms!.flags.value |= PRINT_FLAG.TERRAIN;
        mat.needsUpdate = true;
      }
      replaceTerrainNormals(mesh.geometry, object);
    }
  });
}

function smoothTerrainNormals(
  geometry: THREE.BufferGeometry,
  object: THREE.Object3D,
  out: Float32Array,
): void {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const div = object.userData.div as number | undefined;
  const step = object.userData.step as number | undefined;
  const tileX = object.userData.tileX as number | undefined;
  const tileZ = object.userData.tileZ as number | undefined;
  if (!position || !normal || div === undefined || step === undefined || tileX === undefined || tileZ === undefined) {
    if (normal) {
      for (let i = 0; i < position.count; i++) {
        out[i * 3] = normal.getX(i);
        out[i * 3 + 1] = normal.getY(i);
        out[i * 3 + 2] = normal.getZ(i);
      }
    } else {
      for (let i = 0; i < position.count; i++) out[i * 3 + 1] = 1;
    }
    return;
  }

  const vx = div + 1;
  const topVertices = div * div * 6;
  const accumulated = new Float32Array(vx * vx * 3);
  for (let v = 0; v < topVertices; v += 3) {
    const nx = normal.getX(v);
    const ny = normal.getY(v);
    const nz = normal.getZ(v);
    for (let k = 0; k < 3; k++) {
      const index = v + k;
      const i = Math.round((position.getX(index) - tileX) / step);
      const j = Math.round((position.getZ(index) - tileZ) / step);
      const slot = (j * vx + i) * 3;
      accumulated[slot] += nx;
      accumulated[slot + 1] += ny;
      accumulated[slot + 2] += nz;
    }
  }

  for (let v = 0; v < position.count; v++) {
    if (v >= topVertices) {
      out[v * 3] = normal.getX(v);
      out[v * 3 + 1] = normal.getY(v);
      out[v * 3 + 2] = normal.getZ(v);
      continue;
    }
    const i = Math.round((position.getX(v) - tileX) / step);
    const j = Math.round((position.getZ(v) - tileZ) / step);
    const slot = (j * vx + i) * 3;
    _normal.set(accumulated[slot], accumulated[slot + 1], accumulated[slot + 2]);
    if (_normal.lengthSq() < 1e-8) _normal.set(normal.getX(v), normal.getY(v), normal.getZ(v));
    _normal.normalize();
    out[v * 3] = _normal.x;
    out[v * 3 + 1] = _normal.y;
    out[v * 3 + 2] = _normal.z;
  }
}

/**
 * Adds role flag bits to every material under `root` (the hero car's parts).
 */
export function markPrintFlags(root: THREE.Object3D, bits: number): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    if (Array.isArray(mat)) mat.forEach((m) => addPrintFlags(m, bits));
    else addPrintFlags(mat, bits);
  });
}

function addPrintFlags(mat: THREE.Material, bits: number): void {
  const data = materialData(mat).printUniforms;
  if (data) data.flags.value = (data.flags.value | bits) >>> 0;
}

/** The role flag for the hero car, re-exported so callers do not reach into recipes. */
export const CAR_FLAG = PRINT_FLAG.CAR;
