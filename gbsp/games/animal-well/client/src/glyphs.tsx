// "#" is drawn in the glyph's colour and "+" in its accent; a dim glyph keeps only the cells on its edge.
const art = {
  egg: ["...#...", "..###..", ".#####.", ".#####.", "#######", "#######", "#######", ".#####.", "..###.."],
  flame: ["...#...", "...##..", "..###..", "..####.", ".##+##.", ".#+++##", "##+++##", "##+++##", ".#####."],
  match: [".+.", "+++", "+++", ".#.", ".#.", ".#.", ".#.", ".#.", ".#."],
  firecracker: ["..+..", ".+...", "..#..", "#####", "#####", "#####", "#####", "#####", "#####"],
  key: [".###.", "#...#", "#...#", ".###.", "..#..", "..##.", "..#..", "..##.", "..#.."],
  bunny: [".#...#.", ".#...#.", ".#...#.", ".##.##.", "#######", "##+#+##", "#######", "#######", ".#####."],
  tool: ["...##", "..#..", "..#.#", ".#.#.", ".#...", "#....", "#...."],
  item: [".###.", "#...#", "#.+.#", "#...#", ".###."],
  heart: [".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."],
};

export type Glyph = keyof typeof art;

export const Glyph = ({ name, lit = true }: { name: Glyph; lit?: boolean }) => <Pixels rows={art[name]} lit={lit} className={name} />;

function Pixels({ rows, lit = true, scale = 2, className }: { rows: string[]; lit?: boolean; scale?: number; className?: string }) {
  const filled = (x: number, y: number) => (rows[y]?.[x] ?? ".") !== ".";
  const paths = { "#": "", "+": "" };
  rows.forEach((row, y) =>
    [...row].forEach((cell, x) => {
      if (cell === ".") return;
      const edge = !filled(x - 1, y) || !filled(x + 1, y) || !filled(x, y - 1) || !filled(x, y + 1);
      if (!lit && !edge) return;
      paths[lit ? (cell as "#" | "+") : "#"] += `M${x} ${y}h1v1h-1z`;
    }),
  );
  const width = rows[0]!.length;
  return (
    <svg viewBox={`0 0 ${width} ${rows.length}`} width={width * scale} height={rows.length * scale} shapeRendering="crispEdges" aria-hidden="true" className={["glyph", lit && "lit", className].filter(Boolean).join(" ")}>
      {paths["#"] && <path d={paths["#"]} />}
      {paths["+"] && <path d={paths["+"]} className="accent" />}
    </svg>
  );
}
