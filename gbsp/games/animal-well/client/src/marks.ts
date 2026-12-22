// GBSP's own shapes and colours: a kind number only tells the player's marks apart, it names nothing in the game.
const kinds: { art: string[]; colour: string }[] = [
  { colour: "#ff5c5c", art: ["########", "########", "##....##", "##....##", "##....##", "##....##", "########", "########"] },
  { colour: "#ffa53d", art: ["..####..", ".######.", "##....##", "##....##", "##....##", "##....##", ".######.", "..####.."] },
  { colour: "#6cf07a", art: ["##....##", "###..###", ".######.", "..####..", "..####..", ".######.", "###..###", "##....##"] },
  { colour: "#3fd0ff", art: ["...##...", "...##...", "..####..", "..####..", ".######.", ".######.", "########", "########"] },
  { colour: "#8c9bff", art: ["...##...", "..####..", ".######.", "########", "########", ".######.", "..####..", "...##..."] },
  { colour: "#ff7ad9", art: ["........", "........", "########", "########", "########", "########", "........", "........"] },
  { colour: "#5ff5d0", art: ["###.....", "###.....", "###.....", "........", "........", ".....###", ".....###", ".....###"] },
  { colour: "#ffd84a", art: ["...##...", "...##...", "########", ".######.", "..####..", ".##..##.", "##....##", "#......#"] },
];
const other = { colour: "#d8d8d8", art: ["........", "........", "..####..", "..####..", "..####..", "..####..", "........", "........"] };

export const MARK = 8;

export const mark = (kind: number) => kinds[kind] ?? other;

// The black rim keeps a mark readable over the white pencil and the lavender edges.
export function paintMark(ctx: CanvasRenderingContext2D, kind: number, x: number, y: number, size: number) {
  const { art, colour } = mark(kind);
  const cell = Math.max(1, Math.round(size / MARK));
  const [left, top] = [Math.round(x - (cell * MARK) / 2), Math.round(y - (cell * MARK) / 2)];
  const filled = (x: number, y: number) => art[y]?.[x] === "#";
  const rim = (x: number, y: number) => [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => filled(x + dx, y + dy)));
  ctx.fillStyle = "#000";
  for (let y = -1; y <= MARK; y++) for (let x = -1; x <= MARK; x++) if (!filled(x, y) && rim(x, y)) ctx.fillRect(left + x * cell, top + y * cell, cell, cell);
  ctx.fillStyle = colour;
  for (let y = 0; y < MARK; y++) for (let x = 0; x < MARK; x++) if (filled(x, y)) ctx.fillRect(left + x * cell, top + y * cell, cell, cell);
}
