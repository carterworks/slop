import type { Kind, MapDescription } from "@gbsp/frame/map";
import { MARK, mark, paintMark } from "./marks";
import type { MapReply } from "./types";

const BLACK = [0, 0, 0];
const FILL = [0x2b, 0x1a, 0x60];
const EDGE = [0xb8, 0xa0, 0xf0];
const GRID = [0x1e, 0x17, 0x30];
const PENCIL = [0xfd, 0xfe, 0xfe];
const PENCIL_DIM = [0x6e, 0x6a, 0x80];

type Bitmap = (x: number, y: number) => boolean;

function bitmap(base64: string, map: MapReply): Bitmap {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const stride = Math.ceil(map.width / 8);
  return (x, y) => x >= 0 && y >= 0 && x < map.width && y < map.height && ((bytes[y * stride + (x >> 3)]! >> (x & 7)) & 1) === 1;
}

const plural = (n: number) => (n === 1 ? "1 stamp" : `${n} stamps`);

let last: { map: MapReply; desc: MapDescription | null; paint(dim: boolean): void } | null = null;

export const repaint = (dim: boolean) => last?.paint(dim);

// The map of what the slot has seen, cropped to whole rooms around it and the stamps, with the
// pencil dimmed while one kind of stamp is picked out.
export function describe(map: MapReply, dim: boolean): MapDescription | null {
  if (last?.map === map) return last.desc;
  const revealed = bitmap(map.revealed, map);
  const pencil = bitmap(map.pencil, map);
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -1, -1];
  let drawn = false;
  const include = (x: number, y: number) => {
    [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
  };
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      drawn ||= pencil(x, y);
      if (revealed(x, y) || pencil(x, y)) include(x, y);
    }
  }
  for (const s of map.stamps) {
    include(s.x, s.y);
    include(Math.min(s.x + MARK, map.width) - 1, Math.min(s.y + MARK, map.height) - 1);
  }
  const canvas = document.createElement("canvas");
  const paint = (dim: boolean) => {
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [mx, my] = [left + x, top + y];
        const colour = pencil(mx, my)
          ? dim
            ? PENCIL_DIM
            : PENCIL
          : revealed(mx, my)
            ? revealed(mx - 1, my) && revealed(mx + 1, my) && revealed(mx, my - 1) && revealed(mx, my + 1)
              ? FILL
              : EDGE
            : mx % rw === 0 || my % rh === 0
              ? GRID
              : BLACK;
        image.data.set([...colour, 255], (y * width + x) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
  };
  const { roomWidth: rw, roomHeight: rh } = map;
  const left = Math.floor(minX / rw) * rw;
  const top = Math.floor(minY / rh) * rh;
  const width = Math.min(map.width, Math.ceil((maxX + 1) / rw) * rw) - left;
  const height = Math.min(map.height, Math.ceil((maxY + 1) / rh) * rh) - top;
  last = { map, desc: null, paint };
  if (maxX < 0) return null;
  [canvas.width, canvas.height] = [width, height];
  paint(dim);

  const room = map.saveRoom;
  const inside = room && room.x * rw >= left && room.y * rh >= top && (room.x + 1) * rw <= left + width && (room.y + 1) * rh <= top + height;
  const ids = [...new Set(map.stamps.map((s) => s.kind))].sort((a, b) => a - b);
  const kinds: Kind[] = ids.map((k) => ({ id: String(k), name: `kind ${k}`, colour: mark(k).colour, quiet: true, paint: (ctx, x, y, size) => paintMark(ctx, k, x, y, size) }));
  const marks = [...(map.stamps.length ? [plural(map.stamps.length)] : []), ...(drawn ? ["pencil lines"] : [])].join(", and ");
  last.desc = {
    key: String(map.slot),
    ground: { picture: canvas, width, height },
    markers: map.stamps.map((s) => ({ x: s.x + MARK / 2 - left, y: s.y + MARK / 2 - top, kind: String(s.kind), size: MARK })),
    kinds,
    here: inside ? { x: room.x * rw - left, y: room.y * rh - top, width: rw, height: rh, name: "last saved here" } : undefined,
    label: `Map of what this slot has seen, ${width / rw} by ${height / rh} rooms, with ${marks || "no stamps or pencil lines"}`,
    note: marks || "No stamps or pencil lines yet. Those you put on the game's map show here after you next save at a telephone.",
  };
  return last.desc;
}
