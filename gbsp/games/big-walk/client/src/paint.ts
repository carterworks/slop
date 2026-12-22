// Big Walk's markers, painted like the game's own menus: ink outlines on paper, with the
// hand-painted blob it puts behind a highlight.
import type { Kind, Marker } from "@gbsp/frame/map";

export const INK = "#1b1b1b";
export const PAPER = "#e8e7e3";
export const BLUE = "#4a6fb5";
export const RED = "#c03a0e";
export const YELLOW = "#f2c84b";

type Ctx = CanvasRenderingContext2D;

function blob(ctx: Ctx, x: number, y: number, rx: number, ry: number, seed: number) {
  ctx.beginPath();
  const steps = 32;
  for (let i = 0; i <= steps + 1; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wobble = 1 + 0.07 * Math.sin(a * 3 + seed) + 0.04 * Math.sin(a * 5 + seed * 2);
    ctx.lineTo(x + Math.cos(a) * rx * wobble, y + Math.sin(a) * ry * wobble);
  }
  ctx.closePath();
}

// A flat drop seen from above, its point the way the player faces, with two eyes behind the point.
// The player's own marker in style.css is the same drop: keep the two in step.
function player(ctx: Ctx, x: number, y: number, size: number, m?: Marker, turn = 0) {
  const r = size * 0.4;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.save();
  ctx.rotate(Math.PI / 4);
  ctx.beginPath();
  ctx.roundRect(-r, -r, 2 * r, 2 * r, [0, r, r, r]);
  ctx.restore();
  ctx.lineJoin = "round";
  ctx.lineWidth = size / 9;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = m?.colour ?? BLUE;
  ctx.fill();
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * r * 0.4, -r * 0.5, r * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = PAPER;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(side * r * 0.4, -r * 0.6, r * 0.14, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
  }
  ctx.restore();
}

// Solved: filled ink with a tick; left: hollow paper.
const gourd = (solved: boolean) => (ctx: Ctx, x: number, y: number, size: number, m?: Marker) => {
  const s = size / 22;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.arc(0, 3, 6.5, 0, Math.PI * 2);
  ctx.moveTo(4, -4);
  ctx.arc(0, -4, 4, 0, Math.PI * 2);
  ctx.lineWidth = 4;
  ctx.strokeStyle = m?.colour ?? (solved ? PAPER : INK);
  ctx.stroke();
  ctx.fillStyle = solved ? INK : PAPER;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(1, -8);
  ctx.quadraticCurveTo(3, -11, 5, -11);
  ctx.lineWidth = 2;
  ctx.strokeStyle = solved ? PAPER : INK;
  ctx.stroke();
  if (solved) {
    ctx.beginPath();
    ctx.moveTo(-3, 3);
    ctx.lineTo(-0.5, 5.5);
    ctx.lineTo(3.5, 0.5);
    ctx.stroke();
  }
  ctx.restore();
};

// A little radio: the station's colour once unlocked, hollow paper while locked.
const radio = (unlocked: boolean) => (ctx: Ctx, x: number, y: number, size: number, m?: Marker) => {
  const s = size / 26;
  ctx.save();
  ctx.translate(x, y + 2 * s);
  ctx.scale(s, s);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-4, -6);
  ctx.lineTo(7, -14);
  ctx.lineWidth = 5;
  ctx.strokeStyle = PAPER;
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(-11, -6, 22, 15, 3);
  ctx.lineWidth = 5;
  ctx.strokeStyle = PAPER;
  ctx.stroke();
  ctx.fillStyle = unlocked ? (m?.colour ?? BLUE) : PAPER;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(4.5, 1.5, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-7, -1);
  ctx.lineTo(-2, -1);
  ctx.moveTo(-7, 4);
  ctx.lineTo(-2, 4);
  ctx.stroke();
  ctx.restore();
};

function train(ctx: Ctx, x: number, y: number, size: number, _m?: Marker, turn = 0) {
  const s = size / 34;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  blob(ctx, 0, 0, 17, 16, 7);
  ctx.fillStyle = RED;
  ctx.fill();
  ctx.rotate(turn);
  ctx.fillStyle = PAPER;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-5, -7, 10, 16, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.lineTo(4.5, -8);
  ctx.lineTo(-4.5, -8);
  ctx.fill();
  ctx.restore();
}

// Puzzles' names show from one pixel a metre, where they stop crowding.
export const KINDS = {
  left: { id: "left", name: "Puzzles left", colour: PAPER, paint: gourd(false), size: 22, labelsFrom: 1 },
  solved: { id: "solved", name: "Puzzles solved", colour: INK, paint: gourd(true), size: 22, labelsFrom: 1 },
  unlocked: { id: "unlocked", name: "Stations unlocked", colour: BLUE, paint: radio(true), size: 26 },
  locked: { id: "locked", name: "Stations locked", colour: PAPER, paint: radio(false), size: 26 },
  player: { id: "player", name: "Other players", colour: BLUE, paint: player, size: 44 },
  train: { id: "train", name: "Trains", colour: RED, paint: train, size: 34 },
} satisfies Record<string, Kind>;
