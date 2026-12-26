import { describe, expect, it } from 'vitest';
import { layOut, nameOf, translate } from '../src/render/gpu/glsl';

const shared = layOut([{ name: 'uTime', type: 'float', count: 0 }]);
const made = (vertex: string, fragment: string, defines: string[] = []) => translate({ vertex, fragment, defines, shared, isShared: (n) => n === 'uTime' });

describe('readying GLSL for WebGPU', () => {
  it('lays a block out as std140 does', () => {
    const b = layOut([{ name: 'a', type: 'float', count: 0 }, { name: 'b', type: 'vec3', count: 0 }, { name: 'c', type: 'float', count: 0 }, { name: 'd', type: 'vec2', count: 0 }, { name: 'e', type: 'float', count: 3 }, { name: 'f', type: 'mat4', count: 2 }]);
    expect(b.fields.map((f) => f.offset)).toEqual([0, 16, 28, 32, 48, 96]);
    expect(b.size).toBe(224);
  });

  it('gathers loose uniforms, and leaves out the ones that are shared', () => {
    const p = made('uniform float uTime, uTall; uniform vec4 uLights[4]; void main(){}', 'uniform highp sampler2D uMap; uniform float uTall; void main(){}');
    expect(p.own.fields.map((f) => [f.name, f.count])).toEqual([['uTall', 0], ['uLights', 4]]);
    expect(p.textures).toEqual([{ name: 'uMap', dim: '2d' }]);
    expect(p.fragment).toContain('#define uMap sampler2D(t_uMap,s_uMap)');
    expect(p.vertex).not.toMatch(/uniform float/);
  });

  it('numbers what passes between the stages the same on both sides', () => {
    const p = made('out vec2 vA; flat out vec4 vB, vC;\nvoid main(){}', 'flat in vec4 vC; in vec2 vA;\nout vec4 color; void main(){}');
    expect(p.vertex).toMatch(/location=2\) flat out vec4 vC/);
    expect(p.fragment).toMatch(/location=2\) flat in vec4 vC/);
    expect(p.fragment).toMatch(/location=0\) in vec2 vA/);
    expect(p.fragment).toMatch(/location=0\) out vec4 color/);
  });

  it('leaves the ways in and out of a function alone', () => {
    const p = made('void main(){}', 'void f(in vec3 a,\nout vec2 b){ b=a.xy; }\nvoid main(){}');
    expect(p.fragment).toContain('void f(in vec3 a,\nout vec2 b)');
  });

  it('takes a matrix for each instance a column at a time', () => {
    const p = made('in vec4 aLook; void main(){}', 'void main(){}', ['USE_INSTANCING']);
    expect(p.inputs.get('instanceMatrix')).toEqual({ at: 3, type: 'mat4' });
    expect(p.inputs.get('aLook')!.at).toBe(7);
  });

  it('names shaders by what they say', () => {
    expect(nameOf('a')).toBe(nameOf('a'));
    expect(nameOf('a')).not.toBe(nameOf('b'));
    expect(nameOf('a')).toMatch(/^[0-9a-f]{16}$/);
  });
});
