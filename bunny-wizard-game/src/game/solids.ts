import { ORIGIN_X, ORIGIN_Z, SPAN } from '../world/land';

/** An upright cylinder. It blocks from the side and can be stood on. */
export interface Solid {
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
  /** Seconds until it is solid, for things that are still growing. */
  wait?: number;
}

const BUCKET = 8;
const N = Math.ceil(SPAN / BUCKET);

export class Solids {
  private readonly still = new Map<number, Solid[]>();
  /** Things that move or come and go: few enough to check one by one. */
  moving: Solid[] = [];

  private keys(s: Solid) {
    const out: number[] = [];
    for (let j = this.cell(s.z - s.r - ORIGIN_Z - 1); j <= this.cell(s.z + s.r - ORIGIN_Z + 1); j++)
      for (let i = this.cell(s.x - s.r - ORIGIN_X - 1); i <= this.cell(s.x + s.r - ORIGIN_X + 1); i++) out.push(j * N + i);
    return out;
  }

  add(...all: Solid[]) {
    for (const s of all) for (const key of this.keys(s)) {
      const list = this.still.get(key);
      if (list) list.push(s);
      else this.still.set(key, [s]);
    }
  }

  remove(...all: Solid[]) {
    for (const s of all) for (const key of this.keys(s)) {
      const list = this.still.get(key);
      const i = list?.indexOf(s) ?? -1;
      if (i >= 0) list!.splice(i, 1);
    }
  }

  private cell(v: number) {
    return Math.floor(v / BUCKET);
  }

  /** Visits everything within a metre of the point. */
  near(x: number, z: number, visit: (s: Solid) => void) {
    const list = this.still.get(this.cell(z - ORIGIN_Z) * N + this.cell(x - ORIGIN_X));
    if (list) for (const s of list) visit(s);
    for (const s of this.moving) if (!(s.wait && s.wait > 0)) visit(s);
  }
}
