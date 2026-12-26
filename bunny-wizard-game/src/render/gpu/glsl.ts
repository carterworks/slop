/**
 * Readies the game's GLSL for the compiler that makes WGSL of it. Loose uniforms are gathered into blocks, samplers are
 * split from their textures, and everything that passes between stages is numbered.
 */

export type Type = 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'mat3' | 'mat4';
export interface Field { name: string; type: Type; count: number; offset: number }
export interface Block { fields: Field[]; size: number }
export type Dim = '2d' | '2d-array' | '3d';
export interface Program {
  vertex: string;
  fragment: string;
  own: Block;
  textures: { name: string; dim: Dim }[];
  /** Where each input of a corner goes, by name. */
  inputs: Map<string, { at: number; type: Type }>;
}
export interface Source {
  vertex: string;
  fragment: string;
  defines: readonly string[];
  /** Uniforms that every material shares, which live in a block of their own. */
  shared: Block;
  isShared(name: string): boolean;
}

const DIMS: Record<string, Dim> = { sampler2D: '2d', sampler2DArray: '2d-array', sampler3D: '3d' };
/** Bytes, and what they must start on, as std140 has it. */
const SIZES: Record<Type, [number, number]> = { float: [4, 4], int: [4, 4], bool: [4, 4], vec2: [8, 8], vec3: [12, 16], vec4: [16, 16], mat3: [48, 16], mat4: [64, 16] };
const round = (n: number, to: number) => Math.ceil(n / to) * to;

export function layOut(list: readonly { name: string; type: Type; count: number }[]): Block {
  let offset = 0;
  const fields = list.map((f) => {
    const [size, align] = SIZES[f.type];
    offset = round(offset, f.count ? 16 : align);
    const at = offset;
    offset += f.count ? f.count * round(size, 16) : size;
    return { ...f, offset: at };
  });
  return { fields, size: Math.max(16, round(offset, 16)) };
}

const block = (binding: number, name: string, b: Block) =>
  b.fields.length ? `layout(set=0,binding=${binding},std140) uniform ${name}{ ${b.fields.map((f) => `${f.type === 'bool' ? 'int' : f.type} ${f.type === 'bool' ? `${f.name}_` : f.name}${f.count ? `[${f.count}]` : ''};`).join(' ')} };
${b.fields.filter((f) => f.type === 'bool').map((f) => `#define ${f.name} (${f.name}_!=0)`).join('\n')}` : '';

export const OBJECT = layOut([{ name: 'modelMatrix', type: 'mat4', count: 0 }, { name: 'bindMatrix', type: 'mat4', count: 0 }, { name: 'bindMatrixInverse', type: 'mat4', count: 0 }]);
export const CAMERA = [
  { name: 'projectionMatrix', type: 'mat4', count: 0 }, { name: 'viewMatrix', type: 'mat4', count: 0 },
  { name: 'cameraPosition', type: 'vec3', count: 0 }, { name: 'isOrthographic', type: 'bool', count: 0 },
] as const;
export const FIRST_TEXTURE = 3;

const BUILT_IN: readonly [string, Type, string?][] = [
  ['position', 'vec3'], ['normal', 'vec3'], ['uv', 'vec2'], ['color', 'vec3', 'USE_COLOR'],
  ['skinIndex', 'vec4', 'USE_SKINNING'], ['skinWeight', 'vec4', 'USE_SKINNING'], ['instanceMatrix', 'mat4', 'USE_INSTANCING'],
];

const PASSED = /(?<=^|[;}\n])(\s*)((?:flat|smooth)\s+)?(in|out)\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+(?:\s*,\s*\w+)*)\s*;/g;
/** WGSL takes no matrices as inputs, so they come a column at a time. */
const input = (name: string, type: Type, at: number) => type === 'mat4'
  ? `${[0, 1, 2, 3].map((i) => `layout(location=${at + i}) in vec4 ${name}_${i};`).join(' ')}
#define ${name} mat4(${name}_0,${name}_1,${name}_2,${name}_3)
`
  : `layout(location=${at}) in ${type} ${name};`;
/** WGSL may take it that no number is ever NaN or endless, so these look at the bits. */
const ODD = ['nan:>', 'inf:=='].map((q) => {
  const [name, is] = q.split(':');
  return `bool is${name}_(float v){ return (floatBitsToUint(v)&0x7fffffffu)${is}0x7f800000u; }
bvec3 is${name}_(vec3 v){ return bvec3(is${name}_(v.x),is${name}_(v.y),is${name}_(v.z)); }
bvec4 is${name}_(vec4 v){ return bvec4(is${name}_(v.x),is${name}_(v.y),is${name}_(v.z),is${name}_(v.w)); }
#define is${name} is${name}_`;
}).join('\n');
const names = (list: string) => list.split(',').map((s) => s.trim());

export function translate(s: Source): Program {
  const own = new Map<string, { name: string; type: Type; count: number }>();
  const textures = new Map<string, Dim>();
  const strip = (code: string) => code
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '')
    .replace(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g, (_, type: string, list: string) => {
      for (const one of names(list)) {
        const [, name, count] = /^(\w+)\s*(?:\[\s*(\d+)\s*\])?$/.exec(one) ?? [];
        if (!name) throw new Error(`Cannot read the uniform "${one}"`);
        if (type in DIMS) textures.set(name, DIMS[type]);
        else if (!s.isShared(name) && !OBJECT.fields.some((f) => f.name === name)) own.set(name, { name, type: type as Type, count: Number(count ?? 0) });
      }
      return '';
    });

  const inputs = new Map<string, { at: number; type: Type }>();
  let next = 0;
  const take = (name: string, type: Type) => { inputs.set(name, { at: next, type }); next += type === 'mat4' ? 4 : 1; return inputs.get(name)!.at; };
  const passed = new Map<string, number>();
  const number = (code: string, stage: 'vertex' | 'fragment') => code.replace(PASSED, (_, gap: string, how: string | undefined, way: string, type: Type, list: string) => names(list).map((name) => {
    if (stage === 'vertex' && way === 'in') return gap + input(name, type, take(name, type));
    if (stage === 'fragment' && way === 'out') return `${gap}layout(location=0) out ${type} ${name};`;
    if (!passed.has(name)) passed.set(name, passed.size);
    return `${gap}layout(location=${passed.get(name)}) ${how ?? ''}${way} ${type} ${name};`;
  }).join(''));

  let vertex = strip(s.vertex);
  let fragment = strip(s.fragment);
  const given = BUILT_IN.filter(([, , need]) => !need || s.defines.includes(need)).map(([name, type]) => input(name, type, take(name, type))).join('\n');
  vertex = number(vertex, 'vertex');
  fragment = number(fragment, 'fragment');

  const mine = layOut([...own.values()]);
  const list = [...textures].map(([name, dim]) => ({ name, dim }));
  const reads = list.map(({ name, dim }, i) => {
    const kind = dim === '2d' ? '2D' : dim === '3d' ? '3D' : '2DArray';
    return `layout(set=0,binding=${FIRST_TEXTURE + i * 2}) uniform texture${kind} t_${name}; layout(set=0,binding=${FIRST_TEXTURE + i * 2 + 1}) uniform sampler s_${name};
#define ${name} sampler${kind}(t_${name},s_${name})`;
  }).join('\n');
  const head = `#version 450
${s.defines.map((d) => `#define ${d}`).join('\n')}
#define gl_InstanceID gl_InstanceIndex
#define gl_VertexID gl_VertexIndex
${block(0, 'Shared', s.shared)}
${block(1, 'Own', mine)}
${reads}
`;
  return {
    // Turned over and with depth from 0 to 1, a picture lies in memory just as WebGL lays it, so no shader need know.
    vertex: `${head}${block(2, 'Object', OBJECT)}
${given}
${vertex.replace(/void\s+main\s*\(\s*(?:void)?\s*\)/, 'void drawn()')}
void main(){ drawn(); gl_Position.y=-gl_Position.y; gl_Position.z=(gl_Position.z+gl_Position.w)*.5; }`,
    fragment: `${head}${/\bis(nan|inf)\b/.test(fragment) ? ODD : ''}
${fragment}`,
    own: mine,
    textures: list,
    inputs,
  };
}

/** A name for a shader by what it says. */
export function nameOf(code: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < code.length; i++) {
    const c = code.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
}
