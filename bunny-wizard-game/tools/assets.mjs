/**
 * Fetches the CC0 scans named in assets.json from Poly Haven and packs them for the game into public/scans.
 * A surface written as "ambientcg:<id>" comes from ambientCG instead.
 *   node tools/assets.mjs [name ...]     only these; without names, whatever is missing
 * A surface becomes <name>.webp, its colour, and <name>.data.webp, five grey squares one under another: normal x,
 * normal y (up), roughness, occlusion, height. They are grey because webp halves the resolution of colour.
 * A model becomes <name>.glb, whose meshes are named <mesh>_lod0, _lod1 and so on.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplifyPrimitive, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const OUT = 'public/scans';
const list = JSON.parse(readFileSync('assets.json', 'utf8'));
const wanted = process.argv.slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'scans-'));
mkdirSync(OUT, { recursive: true });

const get = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
};
const files = async (id) => (await get(`https://api.polyhaven.com/files/${id}`)).json();
const save = async (url, to) => {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, Buffer.from(await (await get(url)).arrayBuffer()));
  return to;
};
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const todo = (kind, made) => Object.entries(list[kind]).filter(([name, from]) => !from.madeBy && (wanted.length ? wanted.includes(name) : !existsSync(made(name))));

async function fromPolyHaven(name, id) {
  const f = await files(id);
  const at = (map) => save((f[map]['1k'].jpg ?? f[map]['1k'].png).url, join(tmp, `${name}-${map}`));
  const [color, normal, arm, height] = await Promise.all(['Diffuse', 'nor_gl', 'arm', 'Displacement'].map(at));
  return { color, normal, height, rough: [arm, 'g'], occlusion: [arm, 'r'] };
}

async function fromAmbientCG(name, id) {
  const zip = await save(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`, join(tmp, `${name}.zip`));
  execFileSync('unzip', ['-qo', zip, '*.jpg', '-d', join(tmp, name)]);
  const at = (map) => join(tmp, name, `${id}_1K-JPG_${map}.jpg`);
  return { color: at('Color'), normal: at('NormalGL'), height: at('Displacement'), rough: [at('Roughness'), 'r'], occlusion: [at('AmbientOcclusion'), 'r'] };
}

async function surface([name, id]) {
  const [, other] = /^ambientcg:(.*)$/.exec(id) ?? [];
  const { color, normal, height, rough, occlusion } = await (other ? fromAmbientCG(name, other) : fromPolyHaven(name, id));
  ffmpeg('-i', color, '-vf', 'scale=1024:1024', '-c:v', 'libwebp', '-quality', '84', `${OUT}/${name}.webp`);
  const plane = (i, p, out) => `[${i}]scale=1024:1024,format=gbrp,extractplanes=${p}${out}`;
  ffmpeg('-i', normal, '-i', rough[0], '-i', occlusion[0], '-i', height, '-filter_complex',
    `${plane(0, 'r+g', '[x][y]')};${plane(1, rough[1], '[r]')};${plane(2, occlusion[1], '[o]')};[3]scale=1024:1024,format=gray,normalize[h];[x][y][r][o][h]vstack=5`,
    '-c:v', 'libwebp', '-quality', '68', `${OUT}/${name}.data.webp`);
}

async function model([name, { from, size = 1024, lods, keep, whole }]) {
  const g = (await files(from)).gltf['1k'].gltf;
  const root = join(tmp, name);
  await save(g.url, join(root, 'model.gltf'));
  await Promise.all(Object.entries(g.include).map(([path, i]) => save(i.url, join(root, path))));
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.read(join(root, 'model.gltf'));
  await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  await doc.transform(dedup(), weld());
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    if (keep && !keep.includes(node.getName())) { node.dispose(); continue; }
    // Where a piece lay in its set means nothing here, so each one stands on its own origin, unless the set is one thing.
    const m = node.getWorldMatrix();
    if (!whole) m[12] = m[13] = m[14] = 0;
    transformMesh(mesh, m);
    for (const [i, ratio] of lods.entries()) {
      const copy = doc.createMesh(`${node.getName()}_lod${i}`);
      for (const prim of mesh.listPrimitives()) {
        // Glass is modelled by the game.
        if (whole && prim.getMaterial()?.getAlphaMode() === 'BLEND') continue;
        const p = prim.clone();
        for (const s of p.listSemantics()) p.setAttribute(s, p.getAttribute(s).clone());
        if (p.getIndices()) p.setIndices(p.getIndices().clone());
        copy.addPrimitive(ratio < 1 ? simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio, error: 0.2, lockBorder: false }) : p);
      }
      scene.addChild(doc.createNode(copy.getName()).setMesh(copy));
    }
    node.dispose();
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const t of doc.getRoot().listTextures()) {
    const [a, b] = [join(tmp, `${name}-in`), join(tmp, `${name}-out.webp`)];
    writeFileSync(a, t.getImage());
    ffmpeg('-i', a, '-vf', `scale='min(${size},iw)':-1`, '-c:v', 'libwebp', '-quality', '84', b);
    t.setImage(new Uint8Array(readFileSync(b))).setMimeType('image/webp').setURI('');
  }
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(`${OUT}/${name}.glb`, doc);
  for (const mesh of doc.getRoot().listMeshes()) console.log(' ', mesh.getName(), mesh.listPrimitives().reduce((n, p) => n + p.getIndices().getCount() / 3, 0));
}

try {
  for (const [kind, make, made] of [['surfaces', surface, (n) => `${OUT}/${n}.data.webp`], ['models', model, (n) => `${OUT}/${n}.glb`]]) {
    for (const one of todo(kind, made)) {
      await make(one);
      console.log(one[0], `${Math.round(statSync(kind === 'models' ? made(one[0]) : `${OUT}/${one[0]}.webp`).size / 1024)} kB`);
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
