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
  bouncy?: boolean;
}

const BUCKET = 8;
const N = Math.ceil(SPAN / BUCKET);

export class Solids {
  private readonly still = new Map<number, Solid[]>();
  /** Spells and doors: few enough to check one by one. */
  moving: Solid[] = [];

  add(s: Solid) {
    for (let j = this.cell(s.z - s.r - ORIGIN_Z); j <= this.cell(s.z + s.r - ORIGIN_Z); j++)
      for (let i = this.cell(s.x - s.r - ORIGIN_X); i <= this.cell(s.x + s.r - ORIGIN_X); i++) {
        const key = j * N + i;
        const list = this.still.get(key);
        if (list) list.push(s);
        else this.still.set(key, [s]);
      }
  }

  private cell(v: number) {
    return Math.floor(v / BUCKET);
  }

  /** Visits everything within a bunny's reach of the point. A large solid may be visited more than once. */
  near(x: number, z: number, visit: (s: Solid) => void) {
    const list = this.still.get(this.cell(z - ORIGIN_Z) * N + this.cell(x - ORIGIN_X));
    if (list) for (const s of list) visit(s);
    for (const s of this.moving) if (!(s.wait && s.wait > 0)) visit(s);
  }
}
