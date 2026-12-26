import * as THREE from 'three';
import { U } from '../shared';
import { CAMERA, FIRST_TEXTURE, layOut, nameOf, OBJECT, translate, type Block, type Dim, type Field, type Program, type Type } from './glsl';
import type { Shaders } from './shaders';
import { Sieve, type Sifted } from './sieve';

/** What the game asks of whatever draws it. Three's own WebGL renderer has all of it. */
export interface Renderer {
  autoClear: boolean;
  readonly info: { autoReset: boolean; reset(): void; render: { calls: number; triangles: number } };
  setSize(width: number, height: number, style?: boolean): void;
  setPixelRatio(ratio: number): void;
  setRenderTarget(to: THREE.WebGLRenderTarget | null): void;
  setClearColor(color: THREE.ColorRepresentation, alpha?: number): void;
  clear(color?: boolean, depth?: boolean, stencil?: boolean): void;
  render(scene: THREE.Object3D, camera: THREE.Camera): void;
}

// The browser's own names for these, which the types leave out.
const BUFFER = { read: 1, copyFrom: 4, copyTo: 8, index: 16, vertex: 32, uniform: 64, storage: 128, query: 512 } as const;
const TEXTURE = { copyTo: 2, read: 4, draw: 16 } as const;
const BOTH_STAGES = 3;

const RING = 16 << 20;
const STEP = 256;
const DEPTH: GPUTextureFormat = 'depth32float';

interface Tex { id: number; gpu: GPUTexture; view: GPUTextureView; sampler: GPUSampler; filterable: boolean; version: number }
interface Target {
  /** Tells apart those that need different pipelines. */
  kind: number;
  width: number;
  height: number;
  formats: GPUTextureFormat[];
  samples: number;
  color: GPUTextureView[];
  resolve: (GPUTextureView | undefined)[];
  depth?: GPUTextureView;
  /** Where the depth of the first sample goes, for others to read. */
  depthOut?: GPUTextureView;
  mips: Tex[];
  all: GPUTexture[];
}
interface Compiled {
  program: Program;
  vertex: GPUShaderModule;
  fragment: GPUShaderModule | null;
  inputs: { name: string; at: number; type: Type }[];
  bindings: number[];
  own: Float32Array<ArrayBuffer>;
  ownInts: Int32Array;
  /** Which picture the block was last filled in for, and where in the ring it went. */
  stamp: number;
  offset: number;
  textures: { name: string; dim: Dim; binding: number }[];
  layouts: Map<string, { group: GPUBindGroupLayout; pipeline: GPUPipelineLayout }>;
  groups: Map<string, GPUBindGroup>;
  group: GPUBindGroup | null;
  flags: string;
  skinned: boolean;
}
interface Known { version: number; compiled: Map<string, Compiled | null>; ready: Map<number, GPURenderPipeline> }

const SHARED = Object.entries(U).flatMap(([name, { value }]) => {
  const one: unknown = Array.isArray(value) ? value[0] : value;
  const type = typeOf(one);
  return type ? [{ name, type, count: Array.isArray(value) ? value.length : 0 }] : [];
});
const SHARED_NAMES = new Set([...CAMERA, ...SHARED].map((f) => f.name));

function typeOf(v: unknown): Type | null {
  if (typeof v === 'number') return 'float';
  if (v instanceof THREE.Vector2) return 'vec2';
  if (v instanceof THREE.Vector3 || v instanceof THREE.Color) return 'vec3';
  if (v instanceof THREE.Vector4) return 'vec4';
  if (v instanceof THREE.Matrix4) return 'mat4';
  return null;
}

type Value = number | boolean | THREE.Vector4 | THREE.Color | THREE.Matrix4 | ArrayLike<number>;
function put(f32: Float32Array, i32: Int32Array, at: number, type: Type, v: Value) {
  if (typeof v === 'number' || typeof v === 'boolean') {
    if (type === 'float') f32[at] = Number(v);
    else i32[at] = Number(v);
  } else if ('elements' in v) {
    if (type === 'mat4') f32.set(v.elements, at);
    else for (let i = 0; i < 9; i++) f32[at + Math.floor(i / 3) * 4 + (i % 3)] = v.elements[i];
  } else if ('r' in v) { f32[at] = v.r; f32[at + 1] = v.g; f32[at + 2] = v.b; }
  else if ('x' in v) {
    f32[at] = v.x; f32[at + 1] = v.y;
    if (type !== 'vec2') f32[at + 2] = v.z;
    if (type === 'vec4') f32[at + 3] = v.w;
  } else f32.set(v, at);
}
function fill(f32: Float32Array, i32: Int32Array, base: number, f: Field, v: unknown) {
  if (v === null || v === undefined) return;
  const at = base + f.offset / 4;
  if (!f.count) return put(f32, i32, at, f.type, v as Value);
  const list = v as Value[];
  const step = f.type === 'mat4' ? 16 : f.type === 'mat3' ? 12 : 4;
  for (let i = 0; i < Math.min(f.count, list.length); i++) put(f32, i32, at + i * step, f.type, list[i]);
}

const BLIT = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var how: sampler;
struct V { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V { let q=vec2f(f32((i<<1u)&2u),f32(i&2u)); return V(vec4f(q.x*2.-1.,1.-q.y*2.,0.,1.),q); }
@fragment fn half_(v: V) -> @location(0) vec4f { return textureSampleLevel(src,how,v.uv,0.); }
@fragment fn over(v: V) -> @location(0) vec4f { return textureSampleLevel(src,how,vec2f(v.uv.x,1.-v.uv.y),0.); }`;
const DEPTHS = /* wgsl */ `
@group(0) @binding(0) var src: texture_depth_multisampled_2d;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i<<1u)&2u)*2.-1.,f32(i&2u)*2.-1.,1.,1.); }
@fragment fn first(@builtin(position) at: vec4f) -> @builtin(frag_depth) f32 { return textureLoad(src,vec2i(at.xy),0); }`;

/** Draws Three's scenes with WebGPU, for materials that are all `ShaderMaterial`s in the game's own GLSL. */
export class Gpu implements Renderer {
  autoClear = false;
  readonly info = { autoReset: false, reset: () => { this.info.render.calls = this.info.render.triangles = 0; }, render: { calls: 0, triangles: 0 } };

  private readonly shared: Block = layOut([...CAMERA, ...SHARED]);
  private readonly cpu = new ArrayBuffer(RING);
  private readonly f32 = new Float32Array(this.cpu);
  private readonly i32 = new Int32Array(this.cpu);
  private readonly ring: GPUBuffer;
  private head = 0;
  private encoder: GPUCommandEncoder | null = null;
  private pass: GPURenderPassEncoder | null = null;
  private to: Target;
  private rt: THREE.WebGLRenderTarget | null = null;
  private back!: Target;
  private backTex!: Tex;
  private wipe = { color: false, depth: false };
  private readonly clearColor = { r: 0, g: 0, b: 0, a: 0 };
  private stamp = 0;
  private sharedAt = 0;
  private ids = 1;
  private readonly kinds = new Map<string, number>();
  private readonly shapes = new Map<string, number>();
  private readonly shapeOf = new WeakMap<THREE.BufferGeometry, number>();
  private readonly known = new WeakMap<THREE.Material, Known>();
  private readonly compiled = new Map<string, Compiled>();
  private readonly textures = new WeakMap<THREE.Texture, Tex>();
  private readonly targets = new WeakMap<THREE.WebGLRenderTarget, Target>();
  private readonly buffers = new WeakMap<object, { gpu: GPUBuffer; version: number }>();
  private readonly samplers = new Map<string, GPUSampler>();
  private readonly blanks = new Map<Dim, Tex>();
  private readonly nothing: GPUBuffer;
  private readonly blit: GPUShaderModule;
  private readonly halves = new Map<GPUTextureFormat, GPURenderPipeline>();
  private readonly over: GPURenderPipeline;
  private readonly firsts: GPURenderPipeline;
  private readonly wiper: GPURenderPipeline;
  private readonly dirty = new Set<Tex>();
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();
  private readonly solid: { mesh: THREE.Mesh; z: number; order: number }[] = [];
  private readonly clear_: { mesh: THREE.Mesh; z: number; order: number }[] = [];
  private readonly sieve: Sieve;
  private sifted = new Map<THREE.Mesh, Sifted>();
  private bound: (GPUBuffer | null)[] = [];
  private drawn: GPURenderPipeline | null = null;
  private indexed: GPUBuffer | null = null;

  private constructor(readonly device: GPUDevice, private readonly canvas: HTMLCanvasElement, private readonly context: GPUCanvasContext, private readonly store: Shaders) {
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    this.ring = device.createBuffer({ size: RING, usage: BUFFER.uniform | BUFFER.copyTo | BUFFER.copyFrom });
    this.sieve = new Sieve(device);
    this.nothing = device.createBuffer({ size: 64, usage: BUFFER.vertex });
    this.blit = device.createShaderModule({ code: BLIT });
    this.over = this.full(this.blit, 'over', format);
    const depths = device.createShaderModule({ code: DEPTHS });
    const depthStencil = { format: DEPTH, depthWriteEnabled: true, depthCompare: 'always' } as const;
    this.firsts = device.createRenderPipeline({ layout: 'auto', vertex: { module: depths, entryPoint: 'vs' }, fragment: { module: depths, entryPoint: 'first', targets: [] }, depthStencil });
    this.wiper = device.createRenderPipeline({ layout: 'auto', vertex: { module: depths, entryPoint: 'vs' }, depthStencil });
    this.setSize(canvas.width || 1, canvas.height || 1);
    this.to = this.back;
  }

  /** Nothing, where the browser has no WebGPU worth using. */
  static async open(canvas: HTMLCanvasElement, store: Shaders): Promise<Gpu | null> {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
    if (!adapter || adapter.info.isFallbackAdapter) return null;
    const device = await adapter.requestDevice({ requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [] }).catch(() => null);
    const context = device && canvas.getContext('webgpu') as GPUCanvasContext | null;
    if (!context) return null;
    device.addEventListener('uncapturederror', (e) => console.error(e.error.message));
    device.lost.then(({ reason, message }) => {
      if (reason === 'destroyed') return;
      console.error(message);
      // A canvas that has been WebGPU's can never be WebGL's, so the page starts over, and the save with it.
      const url = new URL(location.href);
      url.searchParams.set('gl', '');
      location.replace(url);
    });
    return new Gpu(device, canvas, context, store);
  }

  private full(module: GPUShaderModule, entryPoint: string, format: GPUTextureFormat) {
    return this.device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint, targets: [{ format }] } });
  }

  // ---- Where it draws -------------------------------------------------------------------------

  setPixelRatio() {}

  setSize(width: number, height: number) {
    this.canvas.width = width;
    this.canvas.height = height;
    if (this.back) { this.flush(); this.back.all[0].destroy(); }
    // The canvas has its first row at the top, so the last step is to turn the picture over onto it.
    const gpu = this.device.createTexture({ size: [width, height], format: 'rgba8unorm', usage: TEXTURE.draw | TEXTURE.read });
    this.backTex = { id: this.ids++, gpu, view: gpu.createView(), sampler: this.sampler({ filter: 'nearest' }), filterable: true, version: 0 };
    const at = this.to === this.back;
    this.back = { kind: this.kindOf(['rgba8unorm'], 1, false), width, height, formats: ['rgba8unorm'], samples: 1, color: [this.backTex.view], resolve: [undefined], mips: [], all: [gpu] };
    if (at) this.to = this.back;
  }

  private kindOf(formats: readonly string[], samples: number, depth: boolean) {
    const key = `${formats.join()}x${samples}${depth}`;
    if (!this.kinds.has(key)) this.kinds.set(key, this.kinds.size);
    return this.kinds.get(key)!;
  }

  private target(rt: THREE.WebGLRenderTarget): Target {
    const had = this.targets.get(rt);
    if (had) return had;
    const { width, height, samples } = rt;
    const all: GPUTexture[] = [];
    const make = (format: GPUTextureFormat, count: number, mips = 1) => {
      const t = this.device.createTexture({ size: [width, height], format, sampleCount: count, mipLevelCount: mips, usage: TEXTURE.draw | TEXTURE.read });
      all.push(t);
      return t;
    };
    const many = Math.max(1, samples);
    // A single red channel beside a depth texture is only there because WebGL must have a colour.
    const looks = rt.depthTexture && rt.texture.format === THREE.RedFormat ? [] : rt.textures;
    const formats = looks.map((t): GPUTextureFormat => (t.type === THREE.HalfFloatType ? 'rgba16float' : 'rgba8unorm'));
    const mips: Tex[] = [];
    const kept = looks.map((t, i) => {
      const gpu = make(formats[i], 1, t.generateMipmaps ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1);
      const tex: Tex = { id: this.ids++, gpu, view: gpu.createView(), sampler: this.samplerOf(t, true), filterable: true, version: 0 };
      this.textures.set(t, tex);
      if (t.generateMipmaps) mips.push(tex);
      return gpu.createView({ mipLevelCount: 1 });
    });
    let depth: GPUTextureView | undefined;
    let depthOut: GPUTextureView | undefined;
    if (rt.depthTexture) {
      const gpu = make(DEPTH, 1);
      this.textures.set(rt.depthTexture, { id: this.ids++, gpu, view: gpu.createView(), sampler: this.samplerOf(rt.depthTexture, false), filterable: false, version: 0 });
      depth = gpu.createView();
    }
    if (many > 1) { depthOut = depth; depth = undefined; }
    if (!depth && rt.depthBuffer) depth = make(DEPTH, many).createView();
    const t: Target = {
      kind: this.kindOf(formats, many, !!depth), width, height, formats, samples: many, depth, depthOut, mips, all,
      color: many > 1 ? formats.map((f) => make(f, many).createView()) : kept, resolve: kept.map((k) => (many > 1 ? k : undefined)),
    };
    this.targets.set(rt, t);
    const gone = () => {
      rt.removeEventListener('dispose', gone);
      this.flush();
      this.targets.delete(rt);
      for (const l of rt.textures) this.textures.delete(l);
      if (rt.depthTexture) this.textures.delete(rt.depthTexture);
      for (const g of all) g.destroy();
    };
    rt.addEventListener('dispose', gone);
    return t;
  }

  setRenderTarget(rt: THREE.WebGLRenderTarget | null) {
    const to = rt ? this.target(rt) : this.back;
    this.rt = rt;
    if (to === this.to) return;
    this.end();
    this.to = to;
  }

  setClearColor(color: THREE.ColorRepresentation, alpha = 1) {
    const c = new THREE.Color(color);
    Object.assign(this.clearColor, { r: c.r, g: c.g, b: c.b, a: alpha });
  }

  clear(color = true, depth = true) {
    if (this.rt?.scissorTest) {
      const pass = this.begin();
      this.frame(pass);
      pass.setPipeline(this.wiper);
      pass.draw(3);
      this.drawn = null;
      return;
    }
    if (this.pass) this.end();
    this.wipe.color ||= color;
    this.wipe.depth ||= depth;
  }

  private begin(): GPURenderPassEncoder {
    if (this.pass) return this.pass;
    const { to, wipe } = this;
    this.encoder ??= this.device.createCommandEncoder();
    this.pass = this.encoder.beginRenderPass({
      timestampWrites: this.timed(),
      colorAttachments: to.color.map((view, i) => ({ view, resolveTarget: to.resolve[i], loadOp: wipe.color ? 'clear' : 'load', storeOp: 'store', clearValue: this.clearColor })),
      depthStencilAttachment: to.depth && { view: to.depth, depthLoadOp: wipe.depth ? 'clear' : 'load', depthStoreOp: 'store', depthClearValue: 1 },
    });
    this.wipe = { color: false, depth: false };
    this.bound = [];
    this.drawn = this.indexed = null;
    return this.pass;
  }

  private clock: { set: GPUQuerySet; names: string[] } | null = null;

  private timed(): GPURenderPassTimestampWrites | undefined {
    const { clock, to } = this;
    if (!clock || clock.names.length >= 60) return undefined;
    const i = clock.names.push(`${to.width}x${to.height}${to.samples > 1 ? ` x${to.samples}` : ''}${to.formats.length ? '' : ' depth'}`) - 1;
    return { querySet: clock.set, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 };
  }

  /** What each pass of a picture costs the GPU, in milliseconds, middling over some frames. */
  async measure(draw: () => void, frames = 24) {
    if (!this.device.features.has('timestamp-query')) return [];
    const set = this.device.createQuerySet({ type: 'timestamp', count: 120 });
    const all = new Map<string, number[]>();
    for (let f = 0; f < frames; f++) {
      this.clock = { set, names: [] };
      draw();
      const { names } = this.clock;
      this.clock = null;
      const size = names.length * 16;
      const [to, out] = [BUFFER.query | BUFFER.copyFrom, BUFFER.read | BUFFER.copyTo].map((usage) => this.device.createBuffer({ size, usage }));
      const encoder = this.device.createCommandEncoder();
      encoder.resolveQuerySet(set, 0, names.length * 2, to, 0);
      encoder.copyBufferToBuffer(to, 0, out, 0, size);
      this.device.queue.submit([encoder.finish()]);
      await out.mapAsync(1);
      const t = new BigUint64Array(out.getMappedRange());
      const seen = new Map<string, number>();
      names.forEach((n, i) => { const k = seen.get(n) ?? 0; seen.set(n, k + 1); const name = `${n} #${k + 1}`; all.set(name, [...(all.get(name) ?? []), Number(t[i * 2 + 1] - t[i * 2]) / 1e6]); });
      out.destroy();
      to.destroy();
    }
    set.destroy();
    return [...all].map(([name, ms]) => ({ name, ms: ms.sort((a, b) => a - b)[ms.length >> 1], share: ms.length / frames }));
  }

  private frame(pass: GPURenderPassEncoder) {
    const { rt, to } = this;
    const v = rt?.viewport;
    if (v) pass.setViewport(v.x, v.y, v.z, v.w, 0, 1);
    else pass.setViewport(0, 0, to.width, to.height, 0, 1);
    if (rt?.scissorTest) pass.setScissorRect(rt.scissor.x, rt.scissor.y, rt.scissor.z, rt.scissor.w);
    else pass.setScissorRect(0, 0, to.width, to.height);
  }

  private end() {
    if (!this.pass && (this.wipe.color || this.wipe.depth)) this.begin();
    if (!this.pass) return;
    this.pass.end();
    this.pass = null;
    const { to } = this;
    for (const t of to.mips) this.dirty.add(t);
    if (!to.depthOut) return;
    const deep = this.encoder!.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: to.depthOut, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
    deep.setPipeline(this.firsts);
    deep.setBindGroup(0, this.device.createBindGroup({ layout: this.firsts.getBindGroupLayout(0), entries: [{ binding: 0, resource: to.depth! }] }));
    deep.draw(3);
    deep.end();
  }

  /** Sends off all that has been asked for so far. */
  private flush() {
    this.end();
    if (this.encoder) {
      this.device.queue.writeBuffer(this.ring, 0, this.cpu, 0, this.head);
      this.device.queue.submit([this.encoder.finish()]);
      this.encoder = null;
    }
    this.head = 0;
    for (const t of this.dirty) this.shrink(t.gpu);
    this.dirty.clear();
  }

  /** Puts the finished picture on the page. */
  present() {
    this.end();
    this.encoder ??= this.device.createCommandEncoder();
    const pass = this.encoder.beginRenderPass({ colorAttachments: [{ view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(this.over);
    pass.setBindGroup(0, this.device.createBindGroup({ layout: this.over.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.backTex.view }, { binding: 1, resource: this.backTex.sampler }] }));
    pass.draw(3);
    pass.end();
    this.flush();
  }

  // ---- What it reads --------------------------------------------------------------------------

  private sampler(o: { filter: GPUFilterMode; mip?: GPUMipmapFilterMode; mips?: boolean; wrap?: GPUAddressMode[]; many?: number }) {
    const { filter, mip = 'nearest', mips = false, wrap = ['clamp-to-edge', 'clamp-to-edge', 'clamp-to-edge'], many = 1 } = o;
    const key = [filter, mip, mips, ...wrap, many].join();
    if (!this.samplers.has(key))
      this.samplers.set(key, this.device.createSampler({ magFilter: filter, minFilter: filter, mipmapFilter: mip, lodMaxClamp: mips ? 32 : 0, addressModeU: wrap[0], addressModeV: wrap[1], addressModeW: wrap[2], maxAnisotropy: many }));
    return this.samplers.get(key)!;
  }

  private samplerOf(t: THREE.Texture, filterable: boolean) {
    const wrap = [t.wrapS, t.wrapT, (t as THREE.Data3DTexture).wrapR ?? THREE.ClampToEdgeWrapping].map((w): GPUAddressMode => (w === THREE.RepeatWrapping ? 'repeat' : w === THREE.MirroredRepeatWrapping ? 'mirror-repeat' : 'clamp-to-edge'));
    const smooth = filterable && t.magFilter === THREE.LinearFilter;
    const mips = t.minFilter !== THREE.LinearFilter && t.minFilter !== THREE.NearestFilter;
    const mip = filterable && t.minFilter === THREE.LinearMipmapLinearFilter ? 'linear' : 'nearest';
    return this.sampler({ filter: smooth ? 'linear' : 'nearest', mip, mips, wrap, many: smooth && mip === 'linear' ? Math.max(1, t.anisotropy) : 1 });
  }

  private blank(dim: Dim): Tex {
    let t = this.blanks.get(dim);
    if (!t) {
      const gpu = this.device.createTexture({ size: [1, 1, 1], dimension: dim === '3d' ? '3d' : '2d', format: 'rgba8unorm', usage: TEXTURE.read });
      t = { id: this.ids++, gpu, view: gpu.createView({ dimension: dim }), sampler: this.sampler({ filter: 'nearest' }), filterable: true, version: 0 };
      this.blanks.set(dim, t);
    }
    return t;
  }

  private texture(t: THREE.Texture | null | undefined, dim: Dim): Tex {
    if (!t) return this.blank(dim);
    let tex = this.textures.get(t);
    if (t.renderTarget && !tex) {
      this.target(t.renderTarget as THREE.WebGLRenderTarget);
      return this.textures.get(t)!;
    }
    if (tex && (t.renderTarget || tex.version === t.version)) return tex;
    const image = t.image as { width: number; height: number; depth?: number; data?: ArrayBufferView<ArrayBuffer> } | null;
    if (!image?.width) return this.blank(dim);
    const { width, height } = image;
    const depth = image.depth ?? 1;
    const srgb = t.colorSpace === THREE.SRGBColorSpace;
    const float = t.type === THREE.FloatType;
    const red = t.format === THREE.RedFormat;
    const format: GPUTextureFormat = float ? (red ? 'r32float' : 'rgba32float') : red ? 'r8unorm' : srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const wants = t.generateMipmaps && t.minFilter !== THREE.LinearFilter && t.minFilter !== THREE.NearestFilter;
    const mips = wants ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1;
    if (!tex || tex.gpu.width !== width || tex.gpu.height !== height || tex.gpu.depthOrArrayLayers !== depth) {
      if (tex) { this.flush(); tex.gpu.destroy(); }
      const gpu = this.device.createTexture({
        size: [width, height, depth], dimension: dim === '3d' ? '3d' : '2d', format, mipLevelCount: mips,
        usage: TEXTURE.read | TEXTURE.copyTo | (dim === '3d' || float ? 0 : TEXTURE.draw),
      });
      tex = { id: this.ids++, gpu, view: gpu.createView({ dimension: dim }), sampler: this.samplerOf(t, !float), filterable: !float, version: 0 };
      this.textures.set(t, tex);
    }
    tex.version = t.version;
    if (image.data) {
      const wide = width * (red ? 1 : 4) * (float ? 4 : 1);
      this.device.queue.writeTexture({ texture: tex.gpu }, image.data, { bytesPerRow: wide, rowsPerImage: height }, [width, height, depth]);
    } else this.device.queue.copyExternalImageToTexture({ source: t.image as ImageBitmap, flipY: t.flipY }, { texture: tex.gpu }, [width, height]);
    if (mips > 1) {
      if (dim === '3d') this.shrinkSolid(tex.gpu, image.data as Uint8Array<ArrayBuffer>, width, mips);
      else this.shrink(tex.gpu);
    }
    t.onUpdate?.(t);
    return tex;
  }

  /** Fills in every smaller size of a texture from the largest. */
  private shrink(gpu: GPUTexture) {
    const { format } = gpu;
    if (!this.halves.has(format)) this.halves.set(format, this.full(this.blit, 'half_', format));
    const pipeline = this.halves.get(format)!;
    const how = this.sampler({ filter: 'linear' });
    const encoder = this.device.createCommandEncoder();
    for (let layer = 0; layer < gpu.depthOrArrayLayers; layer++)
      for (let mip = 1; mip < gpu.mipLevelCount; mip++) {
        const view = (level: number) => gpu.createView({ dimension: '2d', baseMipLevel: level, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: view(mip), loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: view(mip - 1) }, { binding: 1, resource: how }] }));
        pass.draw(3);
        pass.end();
      }
    this.device.queue.submit([encoder.finish()]);
  }

  private shrinkSolid(gpu: GPUTexture, data: Uint8Array<ArrayBuffer>, size: number, mips: number) {
    let from = data;
    for (let mip = 1, n = size >> 1; mip < mips; mip++, n >>= 1) {
      const to = new Uint8Array(n * n * n * 4);
      const m = n * 2;
      for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) sum += from[((x * 2 + (k & 1)) + m * ((y * 2 + ((k >> 1) & 1)) + m * (z * 2 + (k >> 2)))) * 4 + c];
        to[(x + n * (y + n * z)) * 4 + c] = Math.round(sum / 8);
      }
      this.device.queue.writeTexture({ texture: gpu, mipLevel: mip }, to, { bytesPerRow: n * 4, rowsPerImage: n }, [n, n, n]);
      from = to;
    }
  }

  private buffer(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index = false): GPUBuffer {
    const whole = (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : a as THREE.BufferAttribute;
    const plain = index ? !(whole.array instanceof Uint8Array) : whole.array instanceof Float32Array;
    const key = plain ? whole : a;
    const had = this.buffers.get(key);
    if (had && had.version === whole.version) return had.gpu;
    const { updateRanges } = whole;
    // A list of copies has room for many more than are ever out at once, so only what is used is kept here.
    if (plain && !index && updateRanges.length === 1 && !updateRanges[0].start && (a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute && whole.usage === THREE.DynamicDrawUsage) {
      const bytes = updateRanges[0].count * 4;
      let list = had?.gpu;
      if (!list || list.size < bytes) list = this.device.createBuffer({ size: Math.min(whole.array.byteLength, Math.max(1024, Math.ceil(bytes * 1.4 / 64) * 64)), usage: BUFFER.copyTo | BUFFER.vertex | BUFFER.storage });
      if (bytes) this.device.queue.writeBuffer(list, 0, whole.array as Float32Array<ArrayBuffer>, 0, bytes / 4);
      whole.clearUpdateRanges();
      this.buffers.set(key, { gpu: list, version: whole.version });
      return list;
    }
    let data = whole.array as Float32Array<ArrayBuffer>;
    if (!plain) {
      const { count, itemSize } = a;
      if (index) data = Uint32Array.from(whole.array as ArrayLike<number>) as unknown as Float32Array<ArrayBuffer>;
      else {
        data = new Float32Array(count * itemSize);
        const { array } = whole;
        const mixed = (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
        const [stride, offset] = mixed ? [(whole as THREE.InterleavedBuffer).stride, (a as THREE.InterleavedBufferAttribute).offset] : [itemSize, 0];
        const signed = array instanceof Int8Array || array instanceof Int16Array;
        const most = a.normalized ? 2 ** (array.BYTES_PER_ELEMENT * 8 - (signed ? 1 : 0)) - 1 : 1;
        for (let i = 0; i < count; i++) for (let k = 0; k < itemSize; k++) data[i * itemSize + k] = array[i * stride + offset + k] / most;
      }
    }
    const size = Math.ceil(data.byteLength / 4) * 4;
    const { queue } = this.device;
    let gpu = had?.gpu;
    if (gpu && gpu.size === size && plain && updateRanges.length) {
      for (const r of updateRanges) if (r.count) queue.writeBuffer(gpu, r.start * data.BYTES_PER_ELEMENT, data, r.start, r.count);
    } else {
      if (!gpu || gpu.size !== size) gpu = this.device.createBuffer({ size, usage: BUFFER.copyTo | (index ? BUFFER.index : BUFFER.vertex | BUFFER.storage) });
      const odd = data.byteLength % 4;
      queue.writeBuffer(gpu, 0, data.buffer, data.byteOffset, data.byteLength - odd);
      if (odd) { const last = new Uint8Array(4); last.set(new Uint8Array(data.buffer, data.byteOffset + data.byteLength - odd, odd)); queue.writeBuffer(gpu, data.byteLength - odd, last); }
    }
    whole.clearUpdateRanges();
    this.buffers.set(key, { gpu, version: whole.version });
    return gpu;
  }

  // ---- How it draws ---------------------------------------------------------------------------

  private compile(m: THREE.ShaderMaterial, defines: string[]): Compiled | null {
    const program = translate({ vertex: m.vertexShader, fragment: m.fragmentShader, defines, shared: this.shared, isShared: (name) => SHARED_NAMES.has(name) && (!(name in U) || m.uniforms[name] === U[name as keyof typeof U]) });
    const [vn, fn] = [nameOf(program.vertex), nameOf(program.fragment)];
    const key = vn + fn;
    const had = this.compiled.get(key);
    if (had) return { ...had, own: new Float32Array(had.own.length), ownInts: new Int32Array(0), stamp: 0 };
    const [vertex, fragment] = [this.store.get(vn, 'vert', program.vertex), this.store.get(fn, 'frag', program.fragment)];
    if (vertex === null || fragment === null) return null;
    const taken = /@vertex\s*fn \w+\(([^{]*)\{/.exec(vertex)![1];
    const at = new Set([...taken.matchAll(/@location\((\d+)\)/g)].map((q) => Number(q[1])));
    const bindings = [...new Set([...`${vertex}${fragment}`.matchAll(/@binding\((\d+)\)/g)].map((q) => Number(q[1])))].sort((a, b) => a - b);
    const module = (code: string) => this.device.createShaderModule({ code });
    const c: Compiled = {
      program, bindings, vertex: module(vertex),
      // With nothing to say and nothing to leave out, the depth alone will do, which is quicker.
      fragment: /\bdiscard\b|@fragment\s*fn \w+\([^{]*->/.test(fragment) ? module(fragment) : null,
      inputs: [...program.inputs].filter(([, i]) => [0, 1, 2, 3].some((k) => (k === 0 || i.type === 'mat4') && at.has(i.at + k))).map(([name, i]) => ({ name, ...i })),
      own: new Float32Array(program.own.size / 4), ownInts: new Int32Array(0), stamp: 0, offset: 0,
      textures: program.textures.map((t, i) => ({ ...t, binding: FIRST_TEXTURE + i * 2 })).filter((t) => bindings.includes(t.binding)),
      layouts: new Map(), groups: new Map(), group: null, flags: '', skinned: defines.includes('USE_SKINNING'),
    };
    this.compiled.set(key, c);
    return { ...c };
  }

  private take(bytes: number) {
    const at = this.head;
    this.head += Math.ceil(bytes / STEP) * STEP;
    return at;
  }

  private layout(c: Compiled, flags: string) {
    let l = c.layouts.get(flags);
    if (!l) {
      const entries: GPUBindGroupLayoutEntry[] = c.bindings.filter((b) => b < FIRST_TEXTURE).map((binding) => ({ binding, visibility: BOTH_STAGES, buffer: { hasDynamicOffset: true } }));
      c.textures.forEach((t, i) => {
        const smooth = flags[i] === '1';
        entries.push({ binding: t.binding, visibility: BOTH_STAGES, texture: { sampleType: smooth ? 'float' : 'unfilterable-float', viewDimension: t.dim } });
        if (c.bindings.includes(t.binding + 1)) entries.push({ binding: t.binding + 1, visibility: BOTH_STAGES, sampler: { type: smooth ? 'filtering' : 'non-filtering' } });
      });
      const group = this.device.createBindGroupLayout({ entries });
      l = { group, pipeline: this.device.createPipelineLayout({ bindGroupLayouts: [group] }) };
      c.layouts.set(flags, l);
    }
    return l;
  }

  /** Fills in what a material brings of its own, once for each picture it is in. */
  private ready(c: Compiled, m: THREE.ShaderMaterial, mesh: THREE.Mesh) {
    const fresh = c.stamp !== this.stamp;
    if (fresh || m.onBeforeRender !== THREE.Material.prototype.onBeforeRender) {
      c.stamp = this.stamp;
      if (c.bindings.includes(1)) {
        c.offset = this.take(c.program.own.size);
        for (const f of c.program.own.fields) fill(this.f32, this.i32, c.offset / 4, f, m.uniforms[f.name]?.value);
      }
    }
    if (!fresh && !c.skinned) return;
    let flags = '';
    let key = '';
    const list = c.textures.map((t) => {
      const from = t.name === 'boneTexture' ? (mesh as THREE.SkinnedMesh).skeleton.boneTexture : m.uniforms[t.name]?.value as THREE.Texture | null;
      const tex = this.texture(from, t.dim);
      flags += tex.filterable ? 1 : 0;
      key += `${tex.id},`;
      return tex;
    });
    c.flags = flags;
    let group = c.groups.get(key);
    if (!group) {
      const sizes = [this.shared.size, c.program.own.size, OBJECT.size];
      const entries: GPUBindGroupEntry[] = c.bindings.filter((b) => b < FIRST_TEXTURE).map((binding) => ({ binding, resource: { buffer: this.ring, size: sizes[binding] } }));
      c.textures.forEach((t, i) => {
        entries.push({ binding: t.binding, resource: list[i].view });
        if (c.bindings.includes(t.binding + 1)) entries.push({ binding: t.binding + 1, resource: list[i].sampler });
      });
      group = this.device.createBindGroup({ layout: this.layout(c, flags).group, entries });
      if (c.groups.size > 60) c.groups.clear();
      c.groups.set(key, group);
    }
    c.group = group;
  }

  private shape(g: THREE.BufferGeometry): number {
    let id = this.shapeOf.get(g);
    if (id === undefined) {
      const key = Object.entries(g.attributes).map(([k, a]) => `${k}${a.itemSize}${this.steps(a) ? 'i' : ''}${this.spread(a).join('/')}`).join();
      if (!this.shapes.has(key)) this.shapes.set(key, this.shapes.size);
      id = this.shapes.get(key)!;
      this.shapeOf.set(g, id);
    }
    return id;
  }

  /** Where nobody has said how many, as many as there is anything to tell apart. */
  private manyOf(g: THREE.InstancedBufferGeometry) {
    if (Number.isFinite(g.instanceCount)) return g.instanceCount;
    return Math.min(...Object.values(g.attributes).filter((a) => this.steps(a)).map((a) => a.count));
  }

  private steps(a: object) { return !!(a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute; }
  /** From one corner to the next, and where in it this begins, in bytes. */
  private spread(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): [number, number] {
    const i = a as THREE.InterleavedBufferAttribute;
    return i.isInterleavedBufferAttribute && i.data.array instanceof Float32Array ? [i.data.stride * 4, i.offset * 4] : [a.itemSize * 4, 0];
  }

  private pipeline(c: Compiled, m: THREE.ShaderMaterial, g: THREE.BufferGeometry, mirrored: boolean): GPURenderPipeline {
    const { to } = this;
    const buffers = c.inputs.map(({ name, at, type }): GPUVertexBufferLayout => {
      if (type === 'mat4') return { arrayStride: 64, stepMode: 'instance', attributes: [0, 1, 2, 3].map((i) => ({ shaderLocation: at + i, offset: i * 16, format: 'float32x4' })) };
      const a = g.attributes[name];
      if (!a) return { arrayStride: 0, attributes: [{ shaderLocation: at, offset: 0, format: 'float32x4' }] };
      const [arrayStride, offset] = this.spread(a);
      return { arrayStride, stepMode: this.steps(a) ? 'instance' : 'vertex', attributes: [{ shaderLocation: at, offset, format: a.itemSize === 1 ? 'float32' : `float32x${a.itemSize as 2 | 3 | 4}` }] };
    });
    const B = { [THREE.OneFactor]: 'one', [THREE.ZeroFactor]: 'zero', [THREE.SrcAlphaFactor]: 'src-alpha', [THREE.OneMinusSrcAlphaFactor]: 'one-minus-src-alpha', [THREE.SrcColorFactor]: 'src', [THREE.OneMinusSrcColorFactor]: 'one-minus-src' } as Record<number, GPUBlendFactor>;
    const mix = (a: GPUBlendFactor, b: GPUBlendFactor, x = a, y = b): GPUBlendState => ({ color: { srcFactor: a, dstFactor: b }, alpha: { srcFactor: x, dstFactor: y } });
    const blend = m.blending === THREE.AdditiveBlending ? mix(m.premultipliedAlpha ? 'one' : 'src-alpha', 'one', 'one', 'one')
      : m.blending === THREE.CustomBlending ? mix(B[m.blendSrc], B[m.blendDst as number], B[m.blendSrcAlpha ?? m.blendSrc], B[(m.blendDstAlpha ?? m.blendDst) as number])
        : m.blending === THREE.NormalBlending && m.transparent ? mix(m.premultipliedAlpha ? 'one' : 'src-alpha', 'one-minus-src-alpha', 'one') : undefined;
    // Turning the picture over turns every triangle round with it.
    const frontFace = mirrored ? 'ccw' : 'cw';
    const depthStencil: GPUDepthStencilState | undefined = to.depth && { format: DEPTH, depthWriteEnabled: m.depthTest && m.depthWrite, depthCompare: m.depthTest ? (m.depthFunc === THREE.AlwaysDepth ? 'always' : m.depthFunc === THREE.EqualDepth ? 'equal' : 'less-equal') : 'always' };
    return this.device.createRenderPipeline({
      layout: this.layout(c, c.flags).pipeline,
      vertex: { module: c.vertex, buffers },
      fragment: c.fragment || to.formats.length ? { module: c.fragment!, targets: to.formats.map((format) => ({ format, blend, writeMask: m.colorWrite ? 15 : 0 })) } : undefined,
      primitive: { topology: 'triangle-list', frontFace, cullMode: m.side === THREE.DoubleSide ? 'none' : m.side === THREE.BackSide ? 'front' : 'back' },
      depthStencil,
      multisample: { count: to.samples, alphaToCoverageEnabled: to.samples > 1 && m.alphaToCoverage },
    });
  }

  private draw(mesh: THREE.Mesh, scene: THREE.Object3D, camera: THREE.Camera) {
    const m = mesh.material as THREE.ShaderMaterial;
    const g = mesh.geometry;
    const inst = mesh as THREE.InstancedMesh;
    m.onBeforeRender(this as unknown as THREE.WebGLRenderer, scene as THREE.Scene, camera, g, mesh, null as unknown as THREE.Group);
    const many = inst.isInstancedMesh ? inst.count : (g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry ? this.manyOf(g as THREE.InstancedBufferGeometry) : 1;
    const first = g.drawRange.start;
    const count = Math.min((g.index ?? g.attributes.position).count - first, g.drawRange.count);
    let known = this.known.get(m);
    if (!known || known.version !== m.version) this.known.set(m, known = { version: m.version, compiled: new Map(), ready: new Map() });
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh;
    const how = (inst.isInstancedMesh ? 1 : 0) + (skinned ? 2 : 0) + (m.vertexColors && g.attributes.color ? 4 : 0);
    let c = known.compiled.get(`${how}`);
    if (c === undefined) {
      const defines = [how & 1 && 'USE_INSTANCING', how & 2 && 'USE_SKINNING', how & 4 && 'USE_COLOR'].filter((d): d is string => !!d);
      known.compiled.set(`${how}`, c = this.compile(m, defines));
    }
    if (!c || many <= 0 || count <= 0) return;
    this.ready(c, m, mesh);
    const mirrored = mesh.matrixWorld.determinant() < 0;
    const key = this.shape(g) * 4096 + this.to.kind * 16 + how * 2 + (mirrored ? 1 : 0);
    let pipeline = known.ready.get(key);
    if (!pipeline) known.ready.set(key, pipeline = this.pipeline(c, m, g, mirrored));

    const pass = this.begin();
    if (this.drawn !== pipeline) { pass.setPipeline(pipeline); this.drawn = pipeline; }
    const offsets: number[] = [];
    for (const b of c.bindings) {
      if (b === 0) offsets.push(this.sharedAt);
      else if (b === 1) offsets.push(c.offset);
      else if (b === 2) {
        const at = this.take(OBJECT.size);
        this.f32.set(mesh.matrixWorld.elements, at / 4);
        if (skinned) { this.f32.set((mesh as THREE.SkinnedMesh).bindMatrix.elements, at / 4 + 16); this.f32.set((mesh as THREE.SkinnedMesh).bindMatrixInverse.elements, at / 4 + 32); }
        offsets.push(at);
      } else break;
    }
    pass.setBindGroup(0, c.group, offsets);
    const sifted = this.sifted.get(mesh);
    for (let i = 0; i < c.inputs.length; i++) {
      const { name } = c.inputs[i];
      const a = name === 'instanceMatrix' ? inst.instanceMatrix : g.attributes[name];
      const b = name === 'instanceMatrix' && sifted ? sifted.kept : a ? this.buffer(a) : this.nothing;
      if (this.bound[i] !== b) { pass.setVertexBuffer(i, b); this.bound[i] = b; }
    }
    if (g.index) {
      const b = this.buffer(g.index, true);
      if (this.indexed !== b) { pass.setIndexBuffer(b, g.index.array instanceof Uint16Array ? 'uint16' : 'uint32'); this.indexed = b; }
      if (sifted) pass.drawIndexedIndirect(sifted.draws, sifted.at);
      else pass.drawIndexed(count, many, first);
    } else pass.draw(count, many, first);
    this.info.render.calls++;
    this.info.render.triangles += count / 3 * many;
  }

  render(scene: THREE.Object3D, camera: THREE.Camera) {
    if (this.head > RING / 2) this.flush();
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    this.stamp++;
    this.sharedAt = this.take(this.shared.size);
    const own: Record<string, unknown> = { projectionMatrix: camera.projectionMatrix, viewMatrix: camera.matrixWorldInverse, cameraPosition: new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld), isOrthographic: (camera as THREE.OrthographicCamera).isOrthographicCamera ?? false };
    for (const f of this.shared.fields) fill(this.f32, this.i32, this.sharedAt / 4, f, f.name in own ? own[f.name] : U[f.name as keyof typeof U].value);

    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.solid.length = this.clear_.length = 0;
    this.gather(scene, camera);
    this.solid.sort((a, b) => a.order - b.order || a.z - b.z);
    this.clear_.sort((a, b) => a.order - b.order || b.z - a.z);
    this.sifted = this.pass ? new Map() : this.sift(camera);
    this.frame(this.begin());
    for (const { mesh } of this.solid) this.draw(mesh, scene, camera);
    for (const { mesh } of this.clear_) this.draw(mesh, scene, camera);
  }

  private sift(camera: THREE.Camera) {
    const list = this.solid.flatMap(({ mesh }) => {
      const m = mesh as THREE.InstancedMesh;
      const corners = m.geometry.index ? Math.min(m.geometry.index.count - m.geometry.drawRange.start, m.geometry.drawRange.count) : 0;
      return corners && Sieve.worth(m, corners / 3) ? [{ mesh: m, corners, from: this.buffer(m.instanceMatrix) }] : [];
    });
    if (!list.length) return new Map<THREE.Mesh, Sifted>();
    this.encoder ??= this.device.createCommandEncoder();
    const flat = camera as THREE.OrthographicCamera;
    // In a shadow map, whatever is narrower than a texel throws nothing.
    const small = flat.isOrthographicCamera ? (flat.right - flat.left) / (this.rt?.viewport.z ?? this.to.width) * 0.5 : 0;
    return this.sieve.sift(this.encoder, { gpu: this.ring, f32: this.f32, i32: this.i32, take: (n) => this.take(n) }, list, this.frustum, small);
  }

  private gather(o: THREE.Object3D, camera: THREE.Camera) {
    if (!o.visible) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && o.layers.test(camera.layers) && (!o.frustumCulled || this.frustum.intersectsObject(o))) {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
        const { skeleton } = o as THREE.SkinnedMesh;
        skeleton.update();
        if (!skeleton.boneTexture) { skeleton.computeBoneTexture(); skeleton.update(); }
      }
      const e = o.matrixWorld.elements;
      const p = this.m.elements;
      const z = (p[2] * e[12] + p[6] * e[13] + p[10] * e[14] + p[14]) / (p[3] * e[12] + p[7] * e[13] + p[11] * e[14] + p[15]);
      ((mesh.material as THREE.Material).transparent ? this.clear_ : this.solid).push({ mesh, z, order: o.renderOrder });
    }
    for (const c of o.children) this.gather(c, camera);
  }
}
