import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const CACHE = new URL('../node_modules/.cache/wgsl/', import.meta.url).pathname;
mkdirSync(CACHE, { recursive: true });

/** Makes WGSL of one stage of Vulkan's GLSL, or finds what it made before. `name` must tell one text from another. */
export async function toWgsl(name, stage, code) {
  const kept = `${CACHE}${name}.wgsl`;
  if (existsSync(kept)) return readFileSync(kept, 'utf8');
  const dir = mkdtempSync(join(tmpdir(), 'wgsl-'));
  const at = (f) => join(dir, f);
  try {
    writeFileSync(at(`a.${stage}`), code);
    await run('glslang', ['-V', '--target-env', 'vulkan1.1', '-S', stage, '-o', at('a.spv'), at(`a.${stage}`)]);
    await run('spirv-opt', ['-O', '--strip-debug', at('a.spv'), '-o', at('b.spv')]);
    await run('naga', ['--keep-coordinate-space', at('b.spv'), at('b.wgsl')]);
    const made = `diagnostic(off,derivative_uniformity);\n${readFileSync(at('b.wgsl'), 'utf8').replace(/^\s+/gm, '')}`;
    writeFileSync(kept, made);
    return made;
  } catch (e) {
    const said = `${e.stdout ?? ''}${e.stderr ?? ''}` || String(e);
    writeFileSync(`${CACHE}${name}.failed.${stage}`, code);
    throw new Error(`${name} (${stage}): ${said.slice(0, 1500)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Makes WGSL of any shader the page meets that was not packed, so that a changed shader shows without another step. */
export const wgsl = () => ({
  name: 'wgsl',
  configureServer(server) {
    server.middlewares.use('/__wgsl', async (ask, answer) => {
      const q = new URL(ask.url, 'http://x').searchParams;
      let code = '';
      for await (const part of ask) code += part;
      try {
        const [name, stage] = [q.get('name'), q.get('stage')];
        if (!/^[0-9a-f]{16}$/.test(name) || !['vert', 'frag'].includes(stage)) throw new Error('No such shader');
        answer.end(await toWgsl(name, stage, code));
      } catch (e) {
        answer.statusCode = 500;
        answer.end(e.message);
      }
    });
  },
});
