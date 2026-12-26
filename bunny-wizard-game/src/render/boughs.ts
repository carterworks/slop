import * as THREE from 'three';

const W = 2048;
const H = 2048;

/** Cells of the bough sheet, four by two, each twice as tall as wide. Stems start at the bottom middle and grow up. */
export const BOUGH = { fir: 0, thinFir: 1, young: 2, dead: 3, leafy: 4, spray: 5, beard: 6, hanging: 7 } as const;

/** Colour and cover, then the normal, how open a spot is to the sky, and how much light comes through it. */
export const boughs = { uBough: { value: null as THREE.Texture | null }, uBoughFeel: { value: null as THREE.Texture | null } };

/**
 * `boughAt` finds a place on the sheet. `cover` keeps a bough as dense far off as it is near: mipmaps average needles
 * with the gaps between them, and what is left would fail the cutout.
 */
export const BOUGH_GLSL = /* glsl */ `
uniform sampler2D uBough,uBoughFeel;
vec2 boughAt(vec2 uv,float cell){ return (vec2(mod(cell,4.),floor(cell/4.))+vec2(uv.x,1.-uv.y)*vec2(.992,.996)+vec2(.004,.002))*vec2(.25,.5); }
float cover(float a,vec2 x,vec2 y){ x*=${W}.; y*=${H}.; return a*(1.+.15*max(0.,.5*log2(max(1.,max(dot(x,x),dot(y,y)))))); }
`;

let look: OffscreenCanvasRenderingContext2D;

async function sheet(file: string, w: number, h: number) {
  const blob = await (await fetch(`${import.meta.env.BASE_URL}scans/${file}`)).blob();
  const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', resizeWidth: w, resizeHeight: h });
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  c.drawImage(image, 0, 0);
  image.close();
  return c;
}

export async function loadBoughs() {
  const [color, data] = await Promise.all([sheet('boughs.webp', W, H), sheet('boughs.data.webp', W, H * 5)]);
  const a = color.getImageData(0, 0, W, H);
  const d = new Uint32Array(data.getImageData(0, 0, W, H * 5).data.buffer);
  const N = W * H;
  for (let i = 0; i < N; i++) a.data[i * 4 + 3] = d[i + N * 2] & 255;
  // Light and shape are softer than the outline, so half the size is enough for them.
  const feel = new Uint8Array(N);
  for (let y = 0; y < H / 2; y++)
    for (let x = 0; x < W / 2; x++)
      for (const [c, s] of [0, 1, 3, 4].entries()) {
        const i = s * N + y * 2 * W + x * 2;
        feel[(y * W / 2 + x) * 4 + c] = ((d[i] & 255) + (d[i + 1] & 255) + (d[i + W] & 255) + (d[i + W + 1] & 255)) >> 2;
      }
  color.putImageData(a, 0, 0);
  look = color;
  const texture = (pixels: Uint8Array<ArrayBuffer>, w: number, h: number, space: THREE.ColorSpace) => {
    const t = new THREE.DataTexture(pixels, w, h);
    t.colorSpace = space;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  boughs.uBough.value = texture(new Uint8Array(a.data.buffer), W, H, THREE.SRGBColorSpace);
  boughs.uBoughFeel.value = texture(feel, W / 2, H / 2, THREE.NoColorSpace);
}

/** Draws part of a cell into another canvas, for the older sheet of small plants. */
export function drawBough(c: CanvasRenderingContext2D, cell: number, from: number, to: number, size: number) {
  const h = (to - from) * (H / 2);
  c.drawImage(look.canvas, (cell % 4) * (W / 4), (Math.floor(cell / 4) + 1 - to) * (H / 2), W / 4, h, 0, 0, size, size);
}
