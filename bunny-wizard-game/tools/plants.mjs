/**
 * Makes the sheet that every small plant is cut from: public/scans/plants.webp, its colour, and plants.cut.webp, its
 * shape. The leaves, blades and sprigs are Poly Haven's CC0 scans. Broad fronds are put together from scanned ones.
 * Also makes the surface called carpet: moss seen from above, sprig by sprig, in the form that tools/assets.mjs gives.
 *   node tools/plants.mjs
 * Where things lie on the sheet is written down again in SHEET, in src/render/plants.ts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const SOURCES = { fern: 'fern_02', blades: 'grass_medium_02', turf: 'grass_medium_01', moss: 'moss_01', sorrel: 'shrub_sorrel_01', nettle: 'nettle_plant', celandine: 'celandine_01' };
const uri = async (file) => {
  const r = await fetch(file.url);
  if (!r.ok) throw new Error(`${r.status} ${file.url}`);
  return `data:image/${file.url.split('.').pop()};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
};
const sources = Object.fromEntries(await Promise.all(Object.entries(SOURCES).map(async ([name, id]) => {
  const f = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  return [name, await Promise.all([uri(f.Diffuse['1k'].jpg), uri(f.Alpha['1k'].png)])];
})));

async function draw(sources) {
  const S = 2048;
  let seed = 9;
  const rand = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };
  const sheet = (w, h) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  const load = async (src) => createImageBitmap(await (await fetch(src)).blob());
  const cut = {};
  for (const [name, [color, alpha]] of Object.entries(sources)) {
    const [a, b] = await Promise.all([load(color), load(alpha)]);
    const c = sheet(1024, 1024);
    const m = sheet(1024, 1024);
    c.drawImage(a, 0, 0, 1024, 1024);
    m.drawImage(b, 0, 0, 1024, 1024);
    const p = c.getImageData(0, 0, 1024, 1024);
    const q = m.getImageData(0, 0, 1024, 1024).data;
    for (let i = 0; i < q.length; i += 4) p.data[i + 3] = q[i];
    c.putImageData(p, 0, 0);
    cut[name] = c.canvas;
  }
  const tint = (from, f) => {
    const c = sheet(from.width, from.height);
    c.drawImage(from, 0, 0);
    const p = c.getImageData(0, 0, from.width, from.height);
    for (let i = 0; i < p.data.length; i += 4) p.data.set(f(p.data[i], p.data[i + 1], p.data[i + 2]), i);
    c.putImageData(p, 0, 0);
    return c.canvas;
  };
  const out = sheet(S, S);
  /** Sets one piece of a picture into a box of the sheet, whole. */
  const put = (from, [x, y, w, h], [X, Y, W, H]) => out.drawImage(from, x, y, w, h, X + 2, Y + 2, W - 4, H - 4);

  /** The same for a single leaf or flower, without the scraps of its neighbours that reach into the box. */
  const putOne = (from, [x, y, w, h], to) => {
    const c = sheet(w, h);
    c.drawImage(from, x, y, w, h, 0, 0, w, h);
    const p = c.getImageData(0, 0, w, h);
    const of = new Int32Array(w * h);
    const sizes = [0];
    for (let i = 0, id = 0; i < of.length; i++) {
      if (of[i] || p.data[i * 4 + 3] < 60) continue;
      const open = [i];
      of[i] = ++id;
      let n = 0;
      while (open.length) {
        const q = open.pop();
        n++;
        for (const j of [q % w ? q - 1 : -1, q % w < w - 1 ? q + 1 : -1, q - w, q + w]) if (j >= 0 && j < of.length && !of[j] && p.data[j * 4 + 3] >= 60) { of[j] = id; open.push(j); }
      }
      sizes.push(n);
    }
    // The petals of a flower may not touch, and scraps are smaller than any petal.
    const least = Math.max(...sizes) * 0.4;
    for (let i = 0; i < of.length; i++) if (sizes[of[i]] < least) p.data[i * 4 + 3] = 0;
    c.putImageData(p, 0, 0);
    put(c.canvas, [0, 0, w, h], to);
  };

  /** A frond whose leaflets are smaller fronds, each standing on its foot at the bottom middle of its picture. */
  const frond = (W, H, parts, { pairs, reach, foot, angle, wide, stem }) => {
    const c = sheet(W, H);
    const axis = (k) => W / 2 + Math.sin(k * 2.6) * W * 0.012;
    c.lineCap = 'round';
    for (let i = 0; i <= 60; i++) {
      const k = i / 60;
      c.strokeStyle = stem; c.lineWidth = 7 * (1 - k) + 1.5;
      c.beginPath(); c.moveTo(axis(k), H * (1 - k * 0.97)); c.lineTo(axis(k + 1 / 60), H * (1 - (k + 1 / 60) * 0.97)); c.stroke();
    }
    for (let i = 0; i < pairs; i++) for (const s of [-1, 1]) {
      const k = foot + ((i + (s > 0 ? 0.35 : 0)) / pairs) ** 0.93 * (0.985 - foot);
      const len = Math.max(0.03, reach(k)) * W * rand(0.93, 1.05);
      const part = parts[Math.floor(rand(0, parts.length))];
      const w = len * wide * rand(0.92, 1.1);
      c.save();
      c.translate(axis(k), H * (1 - k * 0.97));
      c.rotate(s * (angle(k) + rand(-0.05, 0.05)));
      c.scale(s, 1);
      c.drawImage(part.from, ...part.box, -w / 2, -len, w, len);
      c.restore();
    }
    return c.canvas;
  };
  const FERN = [[92, 118, 146, 600], [322, 28, 146, 610], [524, 28, 152, 400], [734, 118, 122, 610], [524, 524, 122, 400]];
  const green = tint(cut.fern, (r, g, b) => [r * 0.86, g * 0.92, b * 0.95]);
  const pinnae = FERN.map((box) => ({ from: green, box }));
  const lady = { pairs: 30, foot: 0.12, angle: (k) => 1.42 - k * 0.55, wide: 0.27, stem: '#4a4a22', reach: (k) => 0.47 * Math.sin(Math.PI * Math.min(1, 0.2 + k * 0.8)) ** 0.8 };
  out.drawImage(frond(512, 1024, pinnae, lady), 0, 0);
  out.drawImage(frond(512, 1024, pinnae, { ...lady, pairs: 25, wide: 0.3, reach: (k) => 0.46 * Math.sin(Math.PI * Math.min(1, 0.3 + k * 0.7)) ** 0.9 }), 512, 0);
  const rust = tint(cut.fern, (r, g, b) => { const l = (r * 0.3 + g * 0.59 + b * 0.11) / 255; const e = r / (g + 1); return [255 * (0.09 + l * 0.98), 255 * (0.05 + l * 0.68 * (1.1 - e * 0.15)), 255 * (0.03 + l * 0.34)]; });
  const small = [0, 1, 2].map((i) => ({ from: frond(200, 440, FERN.map((box) => ({ from: rust, box })), { pairs: 13 + i, foot: 0.03, angle: (k) => 1.25 - k * 0.4, wide: 0.46, stem: '#5a3518', reach: (k) => 0.48 * (1 - k) ** 0.75 }), box: [0, 0, 200, 440] }));
  out.drawImage(frond(512, 1024, small, { pairs: 13, foot: 0.24, angle: (k) => 1.32 - k * 0.5, wide: 0.5, stem: '#6b4423', reach: (k) => 0.49 * Math.max(0, 1 - (k - 0.2) / 0.82) ** 0.8 }), 1024, 0);
  put(green, [82, 100, 164, 880], [1536, 0, 170, 1024]);
  put(green, [312, 16, 164, 770], [1706, 0, 170, 1024]);
  put(green, [722, 100, 144, 820], [1876, 0, 172, 1024]);

  const wet = tint(cut.blades, (r, g, b) => [r * 0.8, g * 0.84, b * 0.66]);
  [[36, 8, 160, 980], [160, 160, 130, 700], [366, 232, 68, 512], [470, 52, 186, 730], [688, 165, 160, 750], [900, 16, 112, 1010]].forEach((box, i) => put(wet, box, [i * 86, 1024, 86, 512]));
  // Thin blades, straight from the turf scan where they stand side by side.
  [[738, 212, 22, 390], [764, 200, 22, 380], [822, 180, 20, 440], [866, 236, 24, 420]].forEach((box, i) => {
    // Their outline is cut by the mesh, so any gap in the scan is filled in.
    out.fillStyle = ['#5d7434', '#6b7a3a', '#a08c58', '#57702f'][i];
    out.fillRect(516 + i * 60, 1024, 60, 512);
    put(cut.turf, box, [516 + i * 60, 1024, 60, 512]);
  });
  [[205, 760, 300, 145], [600, 770, 215, 108], [36, 890, 172, 112], [250, 908, 262, 98], [590, 884, 220, 132]].forEach((box, i) => put(cut.turf, box, [768 + (i % 2) * 256, 1024 + (i >> 1) * 170, 256, 170]));

  const K = 1024 / 966;
  const sprig = tint(cut.moss, (r, g, b) => [r * 0.78, g * 0.9, b * 0.8]);
  [[50, 80, 110, 175], [625, 150, 145, 300], [802, 160, 105, 175], [50, 615, 155, 200], [250, 625, 165, 240], [468, 595, 120, 265], [680, 615, 165, 240]]
    .forEach(([x, y, w, h], i) => put(sprig, [x * K, y * K, w * K, h * K], [(i % 4) * 128, 1536 + (i >> 2) * 256, 128, 256]));

  [[10, 10, 330, 400], [10, 430, 380, 400]].forEach((box, i) => putOne(tint(cut.sorrel, (r, g, b) => [r * 0.72, g * 0.86, b * 0.72]), box, [512 + i * 170, 1536, 170, 200]));
  putOne(tint(cut.sorrel, (r, g, b) => { const l = Math.min(255, 118 + g * 0.62); return r > g ? [l, l * 0.98, l * 0.985] : [r, g, b]; }), [470, 410, 430, 520], [512, 1736, 156, 156]);
  putOne(cut.sorrel, [470, 410, 430, 520], [668, 1736, 156, 156]);
  putOne(cut.celandine, [282, 760, 140, 158], [824, 1736, 156, 156]);
  putOne(cut.celandine, [30, 14, 196, 200], [512, 1892, 156, 156]);
  putOne(cut.celandine, [764, 132, 220, 215], [668, 1892, 156, 156]);
  putOne(tint(cut.nettle, (r, g, b) => [r * 0.85, g * 0.95, b * 0.85]), [380, 640, 230, 260], [1024, 1536, 170, 200]);

  // Heather was never scanned, so its spikes are drawn: scanned moss stems for the wood, and small bells up them.
  const spike = (x, y, w, h, faded) => {
    out.save();
    out.beginPath(); out.rect(x + 2, y + 2, w - 4, h - 2); out.clip();
    for (let i = 0; i < 11; i++) {
      const lean = rand(-0.34, 0.34);
      const len = h * rand(0.55, 0.96);
      const foot = x + w / 2 + lean * w * 0.3;
      const at = (k) => [foot + Math.sin(lean) * len * k * (0.6 + 0.4 * k), y + h - len * k];
      out.strokeStyle = '#4a3b2a'; out.lineWidth = 2.2;
      out.beginPath(); out.moveTo(...at(0)); out.quadraticCurveTo(...at(0.5), ...at(1)); out.stroke();
      for (let k = 0.12; k < 1; k += 0.011) {
        const [px, py] = at(k);
        const bells = k > 0.42;
        const s = rand(-1, 1);
        out.fillStyle = bells && rand() < 0.86
          ? `hsl(${rand(faded ? 12 : 296, faded ? 30 : 326)} ${rand(faded ? 14 : 20, faded ? 26 : 38)}% ${rand(26, faded ? 46 : 56)}%)`
          : `hsl(${rand(74, 100)} 26% ${rand(15, 30)}%)`;
        out.beginPath(); out.ellipse(px + s * rand(2, 8) * (1.15 - k * 0.7), py, rand(1.5, 3.2), rand(2.4, 4.6), s * 0.9, 0, 6.3); out.fill();
      }
    }
    out.restore();
  };
  spike(1536, 1024, 256, 512, false);
  spike(1792, 1024, 256, 512, true);

  const C = 1024;
  const [looks, tall] = [0, 1].map(() => new OffscreenCanvas(C, C).getContext('2d'));
  looks.fillStyle = '#0c1207'; looks.fillRect(0, 0, C, C);
  tall.fillStyle = '#000'; tall.fillRect(0, 0, C, C);
  const SPRIGS = 5200;
  // Filters are slow, so each sprig is shaded once for each of a few heights and not every time it is drawn.
  const LEVELS = 20;
  const kinds = [0, 1, 2, 4, 5, 6].map((from) => Array.from({ length: LEVELS }, (_, level) => {
    const up = level / (LEVELS - 1);
    return [`brightness(${0.2 + 0.95 * up ** 1.4}) saturate(${0.75 + 0.2 * up})`, `brightness(0) invert(${0.12 + up * 0.85})`].map((filter) => {
      const c = sheet(128, 150);
      c.filter = filter;
      // Only the leafy half: from above, the brown foot of a sprig is out of sight.
      c.drawImage(out.canvas, (from % 4) * 128, 1536 + (from >> 2) * 256, 128, 150, 0, 0, 128, 150);
      return c.canvas.transferToImageBitmap();
    });
  }));
  for (let i = 0; i < SPRIGS; i++) {
    const level = Math.max(0, Math.min(LEVELS - 1, Math.round((i / SPRIGS + rand(-0.05, 0.05)) * (LEVELS - 1))));
    const pair = kinds[Math.floor(rand(0, 6))][level];
    const [x, y, turn, size] = [rand(0, C), rand(0, C), rand(0, 6.283), rand(0.42, 0.72)];
    for (const X of [x - C, x, x + C]) for (const Y of [y - C, y, y + C]) {
      if (X < -120 || Y < -120 || X > C + 120 || Y > C + 120) continue;
      [looks, tall].forEach((c, k) => {
        c.setTransform(new DOMMatrix().translate(X, Y).rotate((turn * 180) / Math.PI).scale(size, size * 0.8));
        c.drawImage(pair[k], -64, -140);
      });
    }
  }
  const lookAt = looks.getImageData(0, 0, C, C).data;
  const rise = new Float32Array(C * C);
  const raised = tall.getImageData(0, 0, C, C).data;
  for (let i = 0; i < rise.length; i++) rise[i] = raised[i * 4] / 255;
  const mean = (v, r) => {
    let from = v;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const to = new Float32Array(v.length);
      for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += from[((y + dy * k + C) % C) * C + ((x + dx * k + C) % C)];
        to[y * C + x] = sum / (2 * r + 1);
      }
      from = to;
    }
    return from;
  };
  const soft = mean(rise, 1);
  const about = mean(rise, 14);
  const data = new Uint8ClampedArray(C * C * 5 * 4).fill(255);
  for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
    const i = y * C + x;
    const dx = soft[y * C + ((x + 1) % C)] - soft[y * C + ((x + C - 1) % C)];
    const dy = soft[((y + 1) % C) * C + x] - soft[((y + C - 1) % C) * C + x];
    const l = Math.hypot(dx * 1.6, dy * 1.6, 1);
    const low = soft[i] - about[i];
    [127.5 - (dx * 1.6 / l) * 127, 127.5 + (dy * 1.6 / l) * 127, 200 - soft[i] * 40, 150 + low * 260, soft[i] * 255].forEach((v, k) => { const j = (i + k * C * C) * 4; data[j] = data[j + 1] = data[j + 2] = v; });
  }

  const p = out.getImageData(0, 0, S, S);
  const d = p.data;
  const cutout = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) { cutout[i] = cutout[i + 1] = cutout[i + 2] = d[i + 3]; cutout[i + 3] = 255; }
  // Colour is spread outward from the leaves, coarse to fine, or their edges would go dark when seen small.
  const levels = [{ n: S, v: Float32Array.from({ length: S * S * 4 }, (_, i) => (i % 4 === 3 ? +(d[i] > 140) : d[i - (i % 4) + 3] > 140 ? d[i] : 0)) }];
  while (levels.at(-1).n > 1) {
    const { n, v } = levels.at(-1);
    const h = n / 2;
    const w = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let k = 0; k < 4; k++) {
      const i = (y * 2 * n + x * 2) * 4 + k;
      w[(y * h + x) * 4 + k] = v[i] + v[i + 4] + v[i + n * 4] + v[i + n * 4 + 4];
    }
    levels.push({ n: h, v: w });
  }
  for (let i = 0; i < S * S; i++) {
    if (d[i * 4 + 3] <= 140) {
      const [x, y] = [i % S, Math.floor(i / S)];
      for (let l = 1; l < levels.length; l++) {
        const { n, v } = levels[l];
        const j = ((y >> l) * n + (x >> l)) * 4;
        if (v[j + 3] > 0) { for (let k = 0; k < 3; k++) d[i * 4 + k] = v[j + k] / v[j + 3]; break; }
      }
    }
    d[i * 4 + 3] = 255;
  }
  const png = async (data, w, h) => {
    const c = sheet(w, h);
    c.putImageData(new ImageData(data, w, h), 0, 0);
    const bytes = new Uint8Array(await (await c.canvas.convertToBlob()).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  };
  return { color: await png(d, S, S), cutout: await png(cutout, S, S), carpet: await png(lookAt, C, C), feel: await png(data, C, C * 5) };
}

const executablePath = process.env.CHROMIUM && existsSync(process.env.CHROMIUM) ? process.env.CHROMIUM : undefined;
const browser = await chromium.launch({ executablePath, channel: executablePath ? undefined : 'chrome', headless: true });
const tmp = mkdtempSync(join(tmpdir(), 'plants-'));
try {
  const made = await (await browser.newPage()).evaluate(draw, sources);
  for (const [part, file, quality] of [['color', 'plants.webp', 86], ['cutout', 'plants.cut.webp', 80], ['carpet', 'carpet.webp', 84], ['feel', 'carpet.data.webp', 68]]) {
    writeFileSync(join(tmp, part), Buffer.from(made[part], 'base64'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(tmp, part), '-c:v', 'libwebp', '-quality', String(quality), `public/scans/${file}`]);
    console.log(file, `${Math.round(statSync(`public/scans/${file}`).size / 1024)} kB`);
  }
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
