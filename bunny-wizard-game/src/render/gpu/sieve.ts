import * as THREE from 'three';

/** Fewer triangles than this are cheaper to draw than to sort out. */
const WORTH = 6000;
/** What wind, lumps and lean may add to a shape's own size. */
const ROOM = 1.2;
const SLOT = 256;
const SLOTS = 512;
const GROUP = 64;

const SIFT = /* wgsl */ `
struct Ask { planes: array<vec4f,6>, ball: vec4f, count: u32, small: f32 }
struct Draw { corners: u32, many: atomic<u32>, first: u32, base: u32, from_: u32 }
@group(0) @binding(0) var<uniform> ask: Ask;
@group(0) @binding(1) var<storage,read> all: array<mat4x4f>;
@group(0) @binding(2) var<storage,read_write> kept: array<mat4x4f>;
@group(0) @binding(3) var<storage,read_write> draw: Draw;
@compute @workgroup_size(${GROUP}) fn main(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=ask.count){ return; }
  let m=all[id.x];
  let c=(m*vec4f(ask.ball.xyz,1.)).xyz;
  let r=ask.ball.w*sqrt(max(dot(m[0].xyz,m[0].xyz),max(dot(m[1].xyz,m[1].xyz),dot(m[2].xyz,m[2].xyz))));
  if(r<ask.small){ return; }
  for(var i=0;i<6;i++){ if(dot(ask.planes[i].xyz,c)+ask.planes[i].w<-r){ return; } }
  kept[atomicAdd(&draw.many,1u)]=m;
}`;

export interface Sifted { kept: GPUBuffer; draws: GPUBuffer; at: number }
export interface Ring { gpu: GPUBuffer; f32: Float32Array; i32: Int32Array; take(bytes: number): number }

/**
 * Leaves out whatever is out of view, copy by copy, on the GPU itself. The shaders that draw the copies never know: they
 * are handed a shorter list of the same matrices.
 */
export class Sieve {
  private readonly pipeline: GPUComputePipeline;
  private readonly draws: GPUBuffer;
  private readonly kept = new WeakMap<THREE.InstancedMesh, { from: GPUBuffer; kept: GPUBuffer; group: GPUBindGroup }>();
  private next = 0;

  constructor(private readonly device: GPUDevice) {
    this.pipeline = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: 4, buffer: { hasDynamicOffset: true } },
        { binding: 1, visibility: 4, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: 4, buffer: { type: 'storage' } },
        { binding: 3, visibility: 4, buffer: { type: 'storage', hasDynamicOffset: true } },
      ] })] }),
      compute: { module: device.createShaderModule({ code: SIFT }) },
    });
    // Indirect, storage, and copied into.
    this.draws = device.createBuffer({ size: SLOT * SLOTS, usage: 256 | 128 | 8 });
  }

  static worth(mesh: THREE.InstancedMesh, triangles: number) {
    return mesh.isInstancedMesh && !mesh.frustumCulled && triangles * mesh.count > WORTH
      && !Object.values(mesh.geometry.attributes).some((a) => (a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute);
  }

  /** `small`: copies with a smaller radius than this, in metres, do not matter to this picture. */
  sift(encoder: GPUCommandEncoder, ring: Ring, meshes: { mesh: THREE.InstancedMesh; corners: number; from: GPUBuffer }[], frustum: THREE.Frustum, small: number) {
    const out = new Map<THREE.Mesh, Sifted>();
    const jobs = meshes.map(({ mesh, corners, from }) => {
      const at = this.next;
      this.next = (this.next + SLOT) % (SLOT * SLOTS);
      const g = mesh.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const { center, radius } = g.boundingSphere!;
      const ask = ring.take(128 + 20);
      const o = ask / 4;
      frustum.planes.forEach((p, i) => ring.f32.set([p.normal.x, p.normal.y, p.normal.z, p.constant], o + i * 4));
      ring.f32.set([center.x, center.y, center.z, radius * ROOM], o + 24);
      ring.i32[o + 28] = mesh.count;
      ring.f32[o + 29] = small;
      ring.i32.set([corners, 0, mesh.geometry.drawRange.start, 0, 0], o + 32);
      encoder.copyBufferToBuffer(ring.gpu, ask + 128, this.draws, at, 20);
      let k = this.kept.get(mesh);
      if (!k || k.from !== from) {
        k?.kept.destroy();
        const kept = this.device.createBuffer({ size: from.size, usage: 128 | 32 });
        k = { from, kept, group: this.device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: ring.gpu, size: 128 } }, { binding: 1, resource: { buffer: from } },
          { binding: 2, resource: { buffer: kept } }, { binding: 3, resource: { buffer: this.draws, size: 20 } },
        ] }) };
        this.kept.set(mesh, k);
      }
      out.set(mesh, { kept: k.kept, draws: this.draws, at });
      return { group: k.group, ask, at, groups: Math.ceil(mesh.count / GROUP) };
    });
    if (!jobs.length) return out;
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    for (const j of jobs) { pass.setBindGroup(0, j.group, [j.ask, j.at]); pass.dispatchWorkgroups(j.groups); }
    pass.end();
    return out;
  }
}
