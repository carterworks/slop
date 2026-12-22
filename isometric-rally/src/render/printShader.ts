/**
 * The print. The scene target is a non-colour RGBA8 cel buffer:
 *   R = recipe id, G = shade step folded with the shadow map, B = role flags.
 * Two passes turn it into newsprint:
 *
 * - PLATE (cel resolution): looks each (recipe, step) up in the biome's 64×4 LUT,
 *   applies registration and the far step, finds the key edges (depth, road,
 *   car keyline) and resolves the per-pixel rules, and packs it all into one
 *   RGBA8 plate texel. Every tap of the cel and depth buffers happens here, once
 *   per scene pixel.
 * - PRINT (print resolution): reads one plate texel, screens the CMY coverages as
 *   silver-age Ben-Day dots, adds hatch, the occlusion disc and the contact spot,
 *   and lays the result over baked newsprint.
 *
 * Resolution: PRINT runs `uPrintScale` print pixels per cel pixel, so dots,
 * hatch and dot edges are finer than the scene while every cel pixel (and every
 * key line tapped at cel texels) stays a whole block. Anything sized in scene
 * terms (the occlusion disc, the contact spot, grain) works in cel pixels.
 *
 * World anchoring: `uScroll` is the camera's snapped pan in cel pixels, so
 * `gl_FragCoord + uScroll * uPrintScale` is a whole print pixel and the screens
 * never crawl; the paper field is baked at resize and stays glued to the sheet.
 */


/** Value noise shared by the paper bake, PLATE and the occluder dither. */
export const NOISE_GLSL = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

/** One octave is enough for the hand wobble; the paper texture carries the rest. */
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

/**
 * 4×4 ordered dither threshold by bit interleaving. A dynamically indexed local
 * array spills to memory on Mali, so the matrix is computed, not looked up.
 */
export const BAYER_GLSL = /* glsl */ `
float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  int xy = x ^ y;
  int v = ((xy & 1) << 3) | ((y & 1) << 2) | (((xy >> 1) & 1) << 1) | ((y >> 1) & 1);
  return (float(v) + 0.5) / 16.0;
}
`;

export const PRINT_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/**
 * Paper is static in screen space, so it is baked into a target on resize rather
 * than re-evaluating six noise fields per pixel every frame. `uPaper` is sRGB: the
 * print pass composites in display space.
 */
export const PAPER_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uPaper;
uniform float uPrintScale;
${NOISE_GLSL}
void main() {
  // Mottle and fibre keep their sheet size; the speckle stays at print resolution.
  vec2 fs = gl_FragCoord.xy / uPrintScale;
  float mottle = vnoise(fs * 0.055);
  float fibre = vnoise(vec2(fs.x * 0.013, fs.y * 0.085));
  float speckle = hash12(floor(gl_FragCoord.xy));
  float m = 1.0 + (mottle - 0.5) * 0.055 + (fibre - 0.5) * 0.045 + (speckle - 0.5) * 0.05;
  gl_FragColor = vec4(uPaper * m, 1.0);
}
`;

/**
 * Plate texel layout (RGBA8, no colour space):
 *   R = cyan level + 4 * magenta level + 16 * yellow level + 64 * screened
 *   G = key-edge ink 0..1
 *   B = shade step + 4 * hatchable + 8 * occluded + 16 * contact + 32 * solid key
 *   A = hand-wobble grain, so the print pass needs no noise of its own
 */
export const PLATE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D tCel;
uniform sampler2D tDepth;
uniform sampler2D tLut;
uniform vec2 uTexel;
uniform vec2 uScroll;
uniform float uNear;
uniform float uFar;
uniform float uAspect;
uniform float uRegistration;
uniform vec2 uRegC;
uniform vec2 uRegM;
uniform vec2 uRegY;
uniform float uCarDepth;
uniform vec2 uBlobCenter;
uniform float uBlobReach;
uniform float uBlobDepth;
uniform float uSkyTopRecipe;
uniform float uSkyLowRecipe;

const float FLAG_ROAD = 1.0;
const float FLAG_CAR = 2.0;
const float FLAG_DUST = 4.0;
const float FLAG_SKID = 8.0;
const float FLAG_KEY = 16.0;
const float FLAG_OCC = 32.0;
const float FLAG_TERRAIN = 128.0;

const float BIT_HATCH = 4.0;
const float BIT_OCC = 8.0;
const float BIT_CONTACT = 16.0;
const float BIT_KEY = 32.0;
${NOISE_GLSL}
float viewZOf(float raw) { return mix(uNear, uFar, raw); }
float viewZAt(vec2 uv) { return viewZOf(texture2D(tDepth, uv).r); }

float printFlags(vec4 cel) { return floor(cel.b * 255.0 + 0.5); }
bool hasFlag(float flags, float bit) { return mod(floor(flags / bit), 2.0) >= 1.0; }

float covToLevel(float v) {
  return v < 0.125 ? 0.0 : (v < 0.375 ? 1.0 : (v < 0.75 ? 2.0 : 3.0));
}

/** CMY levels in rgb; a = 1 for a solid-K recipe, whose CMY plates are empty. */
vec4 lutLevels(float recipe, float shade) {
  vec4 cov = texture2D(tLut, vec2((recipe + 0.5) / 64.0, (shade + 0.5) / 4.0));
  return vec4(covToLevel(cov.r), covToLevel(cov.g), covToLevel(cov.b), cov.a);
}

/** Aerial perspective lowers 100% and 50% inks a level but never deletes a 25% ink. */
vec3 farDrop(vec3 lv, float farBand) {
  return max(lv - farBand, min(lv, 1.0));
}

float roadState(vec2 uv) {
  float f = printFlags(texture2D(tCel, uv));
  if (hasFlag(f, FLAG_DUST) || hasFlag(f, FLAG_SKID)) return -1.0;
  return hasFlag(f, FLAG_ROAD) ? 1.0 : 0.0;
}

float carAt(vec2 uv) {
  return hasFlag(printFlags(texture2D(tCel, uv)), FLAG_CAR) ? 1.0 : 0.0;
}

/**
 * A registration neighbour lends its plate only if it is ordinary printed scenery.
 * The car, key spots, dust, skids and sky are excluded, as are solid-K recipes:
 * borrowing from them puts the car's red outside its keyline, or reads a key
 * pixel's raw R as recipe 0.
 */
float neighbourLevel(vec2 offset, float own, float recipe, float farBand, int ink) {
  vec2 uv = vUv + offset * uTexel;
  vec4 c = texture2D(tCel, uv);
  if (floor(c.r * 255.0 + 0.5) == recipe) return own;
  if (texture2D(tDepth, uv).r > 0.9995) return own;
  float flags = printFlags(c);
  if (hasFlag(flags, FLAG_CAR) || hasFlag(flags, FLAG_KEY) || hasFlag(flags, FLAG_DUST) || hasFlag(flags, FLAG_SKID)) {
    return own;
  }
  bool road = hasFlag(flags, FLAG_ROAD);
  vec4 lv = lutLevels(floor(c.r * 255.0 + 0.5), road ? 0.0 : floor(c.g * 3.0 + 0.5));
  if (lv.a > 0.5) return own;
  vec3 l = !road && hasFlag(flags, FLAG_TERRAIN) ? farDrop(lv.rgb, farBand) : lv.rgb;
  return ink == 0 ? l.r : (ink == 1 ? l.g : l.b);
}

vec4 packPlate(vec3 lv, float screened, float key, float bits, float grain) {
  return vec4((lv.r + 4.0 * lv.g + 16.0 * lv.b + 64.0 * screened) / 255.0, key, bits / 255.0, grain);
}

void main() {
  vec2 celWorld = gl_FragCoord.xy + uScroll;
  vec4 cel = texture2D(tCel, vUv);
  float raw = texture2D(tDepth, vUv).r;
  float grain = vnoise(celWorld * 0.06);
  float wob = 0.68 + 0.7 * grain;

  if (raw > 0.9995) {
    // Three concentric arc bands of adjacent grid tints; paper at the horizon.
    vec2 q = vec2((vUv.x - 0.5) * uAspect, vUv.y + 0.55);
    float r = length(q) + (grain - 0.5) * 0.05;
    float band = clamp(floor(r * 6.0), 0.0, 2.0);
    vec3 lv = band < 0.5
      ? lutLevels(uSkyTopRecipe, 0.0).rgb
      : (band < 1.5 ? lutLevels(uSkyLowRecipe, 0.0).rgb : vec3(0.0));
    gl_FragColor = packPlate(lv, 1.0, 0.0, 0.0, grain);
    return;
  }

  float z = viewZOf(raw);
  float recipe = floor(cel.r * 255.0 + 0.5);
  float flags = printFlags(cel);
  bool isRoad = hasFlag(flags, FLAG_ROAD);
  bool isCar = hasFlag(flags, FLAG_CAR);
  bool isDust = hasFlag(flags, FLAG_DUST);
  bool isSkid = hasFlag(flags, FLAG_SKID);
  bool clean = !isDust && !isSkid;

  if (hasFlag(flags, FLAG_KEY)) {
    gl_FragColor = packPlate(vec3(0.0), 0.0, 1.0, BIT_KEY, grain);
    return;
  }

  float shadeStep = isCar || isRoad ? 0.0 : floor(cel.g * 3.0 + 0.5);
  vec4 own = lutLevels(recipe, shadeStep);
  if (own.a > 0.5) {
    gl_FragColor = packPlate(vec3(0.0), 0.0, 1.0, BIT_KEY, grain);
    return;
  }

  // One level only: a two-level drop bleached the top of the frame into pale,
  // unprinted ground.
  float farT = smoothstep(0.8, 0.94, vUv.y + (grain - 0.5) * 0.03);
  float farBand = farT > 0.5 ? 1.0 : 0.0;
  vec3 lv = own.rgb;
  if (!isCar && !isRoad && clean && hasFlag(flags, FLAG_TERRAIN)) lv = farDrop(lv, farBand);

  if (!isCar && clean && uRegistration > 0.5) {
    // Only a real colour boundary moves a plate. A shifted sample on the same
    // recipe keeps the base levels, so a facet's shade step cannot split the
    // three inks into unrelated ladders (the RGB-confetti failure).
    lv.r = neighbourLevel(uRegC, lv.r, recipe, farBand, 0);
    lv.g = neighbourLevel(uRegM, lv.g, recipe, farBand, 1);
    lv.b = neighbourLevel(uRegY, lv.b, recipe, farBand, 2);
  }

  // Key plate: depth-edge ink. The threshold is a fraction of the visible depth
  // range, so line weight ramps with the gap instead of with absolute distance.
  float zl = viewZAt(vUv - vec2(uTexel.x, 0.0));
  float zr = viewZAt(vUv + vec2(uTexel.x, 0.0));
  float zd = viewZAt(vUv - vec2(0.0, uTexel.y));
  float zu = viewZAt(vUv + vec2(0.0, uTexel.y));
  float gap = max(max(zl, zr), max(zd, zu)) - z;
  float depthSpan = max(1.0, uFar - uNear);
  float sil = smoothstep(depthSpan * 0.004 * wob, depthSpan * 0.012 * wob + 1e-4, gap);
  float crease = smoothstep(depthSpan * 0.0015 * wob, depthSpan * 0.005 * wob + 1e-4, gap) * 0.55;
  float key = clean ? max(sil, crease) : 0.0;

  // Road edge, inked on the road side only: only road pixels pay for the cross
  // taps. Dust and skids sit outside the boundary test.
  if (isRoad && clean) {
    float edge = 0.0;
    if (roadState(vUv - vec2(uTexel.x, 0.0)) == 0.0) edge = 1.0;
    if (roadState(vUv + vec2(uTexel.x, 0.0)) == 0.0) edge = 1.0;
    if (roadState(vUv - vec2(0.0, uTexel.y)) == 0.0) edge = 1.0;
    if (roadState(vUv + vec2(0.0, uTexel.y)) == 0.0) edge = 1.0;
    key = max(key, edge);
  }

  // Car keyline comes from the role flag, not a depth window or a halo.
  if (isCar) {
    float e = 0.0;
    e = max(e, 1.0 - carAt(vUv - vec2(uTexel.x, 0.0)));
    e = max(e, 1.0 - carAt(vUv + vec2(uTexel.x, 0.0)));
    e = max(e, 1.0 - carAt(vUv - vec2(0.0, uTexel.y)));
    e = max(e, 1.0 - carAt(vUv + vec2(0.0, uTexel.y)));
    e = max(e, 1.0 - carAt(vUv - vec2(uTexel.x * 2.0, 0.0)));
    e = max(e, 1.0 - carAt(vUv + vec2(uTexel.x * 2.0, 0.0)));
    e = max(e, 1.0 - carAt(vUv - vec2(0.0, uTexel.y * 2.0)));
    e = max(e, 1.0 - carAt(vUv + vec2(0.0, uTexel.y * 2.0)));
    key = max(key, e);
  }

  float screened = isCar || isRoad || isSkid ? 0.0 : 1.0;
  float bits = shadeStep;
  if (clean && !isRoad && !isCar) bits += BIT_HATCH;
  if (hasFlag(flags, FLAG_OCC) && clean && z < uCarDepth - 0.02) bits += BIT_OCC;
  // The contact spot is a small ellipse: only pixels near it carry the bit, so the
  // PRINT branch runs on a few hundred pixels, not on everything below the car.
  if (!isCar && z >= uBlobDepth - 0.35 && length(gl_FragCoord.xy - uBlobCenter) < uBlobReach) {
    bits += BIT_CONTACT;
  }
  gl_FragColor = packPlate(lv, screened, key, bits, grain);
}
`;

/**
 * PRINT composites in display (sRGB) space: the ink transmittances and paper are
 * pre-encoded, so there is no per-fragment colour-space conversion. Products of
 * gamma-encoded transmittances match the linear product to within the dot edge.
 */
export const PRINT_FRAG = /* glsl */ `
precision mediump float;
varying vec2 vUv;

uniform sampler2D tPlate;
uniform sampler2D tPaper;
uniform highp vec2 uScroll;
uniform highp float uCell;
uniform highp float uPrintScale;
uniform vec2 uDotRadius;
uniform float uInk;
uniform float uDots;
uniform float uHatch;
uniform float uRegistration;
uniform vec2 uRegC;
uniform vec2 uRegM;
uniform vec2 uRegY;
uniform highp vec2 uCarCenter;
uniform highp float uCarRadius;
uniform highp vec2 uBlobCenter;
uniform float uBlobStrength;
uniform vec2 uBlobAxis;
uniform float uOccStrength;
uniform vec3 uPaper;

/** Aged-newsprint process inks as sRGB transmittances. Highlights are paper, never white. */
const vec3 INK_C = vec3(0.000, 0.680, 0.938);
const vec3 INK_M = vec3(0.925, 0.000, 0.549);
const vec3 INK_Y = vec3(1.000, 0.949, 0.000);
/**
 * Flat (unscreened) 25% and 50% tints, encoded from the linear mix: a half-way mix
 * of encoded values is far off (the rosette-grey road turned teal).
 */
const vec3 FLAT_C1 = vec3(0.881, 0.933, 0.985);
const vec3 FLAT_C2 = vec3(0.735, 0.860, 0.970);
const vec3 FLAT_M1 = vec3(0.982, 0.881, 0.914);
const vec3 FLAT_M2 = vec3(0.963, 0.735, 0.816);
const vec3 FLAT_Y1 = vec3(1.000, 0.987, 0.881);
const vec3 FLAT_Y2 = vec3(1.000, 0.975, 0.735);
/** Key ink leaves 3.5% of the paper (linear), i.e. 0.206 encoded. */
const float KEY_KEEP = 0.206;
/** The contact spot is a shade blacker than the key plate. */
const float SPOT_KEEP = 0.172;

/** Screen angles as rotations: cyan 105, magenta 75, yellow 0, key 45 degrees. */
const vec2 ROT_C = vec2(-0.258819, 0.965926);
const vec2 ROT_M = vec2(0.258819, 0.965926);
const vec2 ROT_Y = vec2(1.0, 0.0);
const vec2 ROT_K = vec2(0.707107, 0.707107);
/** Hatch directions, 0.62 and -0.47 rad. */
const vec2 ROT_H1 = vec2(0.813878, 0.580998);
const vec2 ROT_H2 = vec2(0.891568, -0.452886);
/** Occlusion fill: 12% paper holes in a K screen, radius in cells. */
const float OCC_HOLE = 0.1954;
${BAYER_GLSL}
/** Distance from the nearest screen-cell centre, in print pixels. */
float cellDistance(highp vec2 fc, vec2 rot) {
  highp vec2 p = vec2(fc.x * rot.x - fc.y * rot.y, fc.x * rot.y + fc.y * rot.x) / uCell;
  return length(fract(p) - 0.5) * uCell;
}

/**
 * One ink of the silver-age screen from its grid level: 25% positive dots, 50%
 * negative holes (both with newsprint dot gain baked into uDotRadius), solids flat.
 */
float screenInk(highp vec2 fc, vec2 rot, float level) {
  if (level < 0.5) return 0.0;
  if (level > 2.5) return 1.0;
  bool positive = level < 1.5;
  float r = (positive ? uDotRadius.x : uDotRadius.y) * uCell;
  float spot = 1.0 - smoothstep(r - 0.35, r + 0.35, cellDistance(fc, rot));
  return positive ? spot : 1.0 - spot;
}

vec3 flatInk(float level, vec3 solid, vec3 fifty, vec3 twentyFive) {
  return level < 0.5 ? vec3(1.0) : (level < 1.5 ? twentyFive : (level < 2.5 ? fifty : solid));
}

/** One ink of the key plate: a wobbly stripe field, screen-space constant width. */
float stripe(highp vec2 p, vec2 rot, float spacing, float width, float wobble) {
  highp float y = p.x * rot.y + p.y * rot.x + wobble;
  float d = abs(fract(y / spacing) - 0.5) * spacing;
  return 1.0 - smoothstep(width * 0.5, width * 0.5 + 0.8, d);
}

void main() {
  highp vec2 fcPaper = gl_FragCoord.xy;
  highp vec2 fcWorld = fcPaper + uScroll * uPrintScale;
  highp vec2 celPaper = fcPaper / uPrintScale;
  vec4 plate = texture2D(tPlate, vUv);
  vec3 col = texture2D(tPaper, vUv).rgb;

  float packed = floor(plate.r * 255.0 + 0.5);
  float bits = floor(plate.b * 255.0 + 0.5);
  if (bits >= 32.0) {
    gl_FragColor = vec4(uPaper * mix(1.0, KEY_KEEP, uInk), 1.0);
    return;
  }
  float lc = mod(packed, 4.0);
  float lm = mod(floor(packed / 4.0), 4.0);
  float ly = mod(floor(packed / 16.0), 4.0);
  bool screened = packed >= 64.0;
  float shadeStep = mod(bits, 4.0);
  bool hatchable = mod(floor(bits / 4.0), 2.0) > 0.5;
  bool occluded = mod(floor(bits / 8.0), 2.0) > 0.5;
  bool contact = mod(floor(bits / 16.0), 2.0) > 0.5;

  if (uDots > 0.5 && screened) {
    highp vec2 slip = uRegistration * uPrintScale * vec2(1.0);
    col *= mix(vec3(1.0), INK_C, screenInk(fcWorld + uRegC * slip, ROT_C, lc));
    col *= mix(vec3(1.0), INK_M, screenInk(fcWorld + 7.0 + uRegM * slip, ROT_M, lm));
    col *= mix(vec3(1.0), INK_Y, screenInk(fcWorld + 13.0 + uRegY * slip, ROT_Y, ly));
  } else {
    col *= flatInk(lc, INK_C, FLAT_C2, FLAT_C1);
    col *= flatInk(lm, INK_M, FLAT_M2, FLAT_M1);
    col *= flatInk(ly, INK_Y, FLAT_Y2, FLAT_Y1);
  }

  float key = plate.g;
  float grain = plate.a;

  // Pen strokes are print-resolution: spacing follows the dot pitch and the
  // stroke stays a hair over one print pixel, so hatch reads as fine pen over the
  // dots. Deliberately patchy: Ditko feathering leaves most of a fill clean.
  if (uHatch > 0.5 && hatchable && shadeStep > 1.5) {
    float hatchSpacing = max(4.0, uCell * 1.35);
    float hatchWidth = max(1.1, uCell * 0.26);
    float warp = (grain - 0.5) * 7.0 * uPrintScale;
    if (shadeStep > 2.5) {
      float hatch = stripe(fcWorld, ROT_H1, hatchSpacing, hatchWidth, warp);
      hatch = max(hatch, stripe(fcWorld, ROT_H2, hatchSpacing, hatchWidth, warp + 2.1 * uPrintScale));
      hatch *= smoothstep(0.55, 0.78, grain);
      key = max(key, hatch);
    } else {
      float patchiness = smoothstep(0.78, 0.92, grain);
      key = max(key, stripe(fcWorld, ROT_H1, hatchSpacing, hatchWidth, warp) * patchiness);
    }
  }

  // Occlusion as a Ditko black spot: a K 45° screen inside the disc, a heavy
  // rim and a thin 1.3R echo, drawn only on the occluder's own role pixels.
  if (occluded && uOccStrength > 0.0) {
    float rn = length((celPaper - uCarCenter) * vec2(1.0, 1.2)) / uCarRadius;
    float hole = OCC_HOLE * uCell;
    float fill = smoothstep(hole - 0.35, hole + 0.35, cellDistance(fcWorld, ROT_K)) * step(rn, 1.0);
    float rim = smoothstep(0.90, 0.94, rn) * (1.0 - smoothstep(0.98, 1.02, rn));
    float echo = smoothstep(1.27, 1.30, rn) * (1.0 - smoothstep(1.32, 1.35, rn));
    key = max(key, max(fill, max(rim, echo)) * uOccStrength);
  }

  col *= 1.0 - key * uInk * (1.0 - KEY_KEEP);

  // Contact spot: solid ink at any strength. Fading shrinks the ellipse and
  // dithers its rim instead of mixing toward grey, so a jump never prints a
  // grey smudge.
  if (contact && uBlobStrength > 0.05) {
    highp vec2 d = celPaper - uBlobCenter;
    vec2 q = vec2(d.x * uBlobAxis.x + d.y * uBlobAxis.y, -d.x * uBlobAxis.y + d.y * uBlobAxis.x)
      / vec2(max(1.0, uCarRadius * 0.55), max(1.0, uCarRadius * 0.22));
    float size = mix(0.45, 1.0, uBlobStrength);
    float bd = length(q) / size;
    float rim = 1.0 - smoothstep(0.78, 1.0, bd);
    if (bd < 0.78 || bayer4(fcPaper) < rim) col = uPaper * SPOT_KEEP;
  }

  gl_FragColor = vec4(col, 1.0);
}
`;
