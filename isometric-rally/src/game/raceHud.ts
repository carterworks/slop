/**
 * Race HUD on the device-resolution overlay canvas. Everything here is caption-box
 * furniture: paper/tab stock, keylines, offset plates and lettering. Formatting and
 * layout are pure so they can be tested without a DOM.
 */
import { mulberry32 } from '../core/rng';
import type { PaceNote } from './paceNotes';
import type { InputState } from './input';
import type { Race, RaceMedal, RaceMedalTimes } from './race';

export type RaceView = Pick<
  Race,
  | 'phase'
  | 'countdown'
  | 'time'
  | 'lastSplitDelta'
  | 'bestTime'
  | 'medal'
  | 'driftScore'
  | 'driftCombo'
  | 'driftPending'
  | 'valid'
  | 'medalTimes'
  | 'previousBest'
  | 'bestDrift'
  | 'previousBestDrift'
  | 'events'
>;

export type TouchView = Pick<InputState, 'touchActive' | 'steerAnchor' | 'steerPos' | 'gasPos' | 'throttle'>;

export type HintDevice = 'touch' | 'keyboard';

/** What the running stage tab needs; `RallyCardView` satisfies it too. */
export interface StageTabView {
  /** 1-based stage the tab reports. */
  stage: number;
  stages: number;
}

/** One stage line on a finished rally card: what it was called, what it took, what it earned. */
export interface RallyStageChip {
  /** Short stage name, lettered as given ("FOREST"). */
  name: string;
  /** The stage's finished time, seconds. */
  time: number;
  medal: RaceMedal;
}

/** What the finish card needs from the live rally; null in single-map play. */
export interface RallyCardView extends StageTabView {
  /** Running total of clean stages; null once any stage was cut. */
  total: number | null;
  /** True after the last stage: the card reports the rally, not a stage. */
  done: boolean;
  medal: RaceMedal;
  /** Summed-par lines, so the card measures against the whole rally. */
  medalTimes: RaceMedalTimes;
  /** The best total for this stage order going into the rally; null with none. */
  previousBest: number | null;
  /** Running total after the reported stage minus the PB's at the same stage; null with no split. */
  splitDelta: number | null;
  /** Every finished stage in order; the card letters them as chips once the rally is done. */
  stageChips: RallyStageChip[];
}

export interface RaceHud {
  /** Returns true when it drew anything; the overlay uses it for its dirty flag. */
  draw(
    race: RaceView,
    input: TouchView,
    cssW: number,
    cssH: number,
    dpr: number,
    now: number,
    /** Player minus ghost at the player's arc length, seconds; null with no tape. */
    ghostGap?: number | null,
    /** The live pace-note caption, or null/omitted when there is nothing to letter. */
    pace?: PaceCaptionView | null,
    /** True while the grid waits for gas; the hint that asks for it pulses. */
    held?: boolean,
    /** The finish card's rally lines, or null/omitted in single-map play. */
    rally?: RallyCardView | null,
    /** The live stage tab's numbers while a rally runs; null/omitted in single-map play. */
    stage?: StageTabView | null,
  ): boolean;
  /** `mode` overrides device detection; otherwise `is-touch` on the root is re-read on every call. */
  showHint(on: boolean, leftHanded?: boolean, mode?: HintDevice): void;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RaceHudLayout {
  portrait: boolean;
  /** Worst-case minimap inset, including its border. */
  minimap: Rect;
  /** Top-right debug tabs; kept out of the timer/split captions. */
  reserved: Rect;
  /** Running time, top-left in the slot B7 freed when the stats pill folded into Debug. */
  timer: Rect;
  /** Split/delta, stacked directly under the timer (or under the rally stage tab). */
  delta: Rect;
  /** "STAGE 1/2" while a rally runs; zero-sized in single-map play. */
  stage: Rect;
  /** Live gap to the PB ghost, the third caption in the top-left stack. */
  ghost: Rect;
  driftPending: Rect;
  driftTotal: Rect;
  hintSteer: Rect;
  hintGas: Rect;
  /** One caption in the steer/gas band when the device has a keyboard. */
  hintKeys: Rect;
  /**
   * Narrator caption for the next pace note: top-centre under the minimap in landscape,
   * under the timer stack in portrait.
   */
  pace: Rect;
  finish: Rect;
  /**
   * The run's drift badge and the map's best, side by side on the finish card.
   * Card-local: the origin is the card's centre, so the draw pass needs no extra maths.
   */
  cardDrift: Rect;
  cardBest: Rect;
  /** Nominal ink box of the 3-2-1 numeral; the car is the hero, so it never sits there. */
  countdown: Rect;
  /** Display size of the countdown numeral, ~70% of the original centre stamp. */
  countdownSize: number;
}

const INK = '#14100a';
const PAPER = '#f4ead0';
const PAPER_DIM = '#e2d4b2';
const TAB = '#f1db00';
/** Faster than the PB reads as a blue ink; slower as a red one. */
const FASTER = '#0d6b8a';
const SLOWER = '#c2182b';
const SILVER = '#e8e2d2';
const BRONZE = '#dd9a4e';

const SAFE_X = 10;
const SAFE_TOP = 8;
/** The rally stage tab: a small paper strip under the timer, with the split stack below it. */
const STAGE_TAB_H = 20;
const STAGE_TAB_MAX_W = 100;
const TAU = Math.PI * 2;
/** Countdown beats: 1.5 s split into three 0.5 s pops. */
const BEAT = 0.5;
const COUNT_POP = 0.4;
/** The countdown stamp now reads at ~70% of its original size, off the car. */
const COUNT_SIZE = 0.7;
/** Widest countdown word ("GO!") in ems of the numeral size, for the layout box. */
const COUNT_WIDE = 2.6;
const DELTA_LIFE = 1.5;
const LOST_LIFE = 0.6;
const BANK_LIFE = 0.5;
/** A pace note is lettered this many seconds before its entry, at the current speed. */
export const PACE_LEAD_SECONDS = 1.6;
/** The caption then holds this long, long enough to read at speed. */
export const PACE_HOLD_SECONDS = 1.2;
/** Below this speed a distance-to-time prediction is noise; no caption. */
const PACE_MIN_SPEED = 2;
/** Caption lettering at its settled size; the sprite is baked larger and scaled down. */
const PACE_FONT = 14;
const PACE_BAKE = 48;
/** The ghost tab reads a new gap ten times a second; a per-frame readout just flickers. */
export const GHOST_GAP_HZ = 10;
/** A whole 0.25 s taken off the PB in one refresh is a pulse worth showing. */
export const GHOST_GAIN_PULSE = 0.25;
export const GHOST_PULSE_SECONDS = 0.35;
const GHOST_GAP_PERIOD = 1 / GHOST_GAP_HZ;
/** Narrower than the split so it clears the GO! stamp in a landscape top-left frame. */
const GHOST_TAB_W = 112;
const GHOST_TAB_H = 22;

const CAPTION_STACK = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
const DISPLAY_STACK = '"Arial Black", Impact, "Helvetica Neue", Arial, sans-serif';
export const KEY_HINT = '← → STEER · ↑/SPACE GAS · SHIFT DRIFT · R RESTART';
const fontCache = new Map<number, string>();

function captionFont(px: number, weight = 800): string {
  const key = weight * 1000 + px;
  let font = fontCache.get(key);
  if (font === undefined) {
    font = `${weight} ${px}px ${CAPTION_STACK}`;
    fontCache.set(key, font);
  }
  return font;
}

function displayFont(px: number): string {
  const key = 1_000_000 + px;
  let font = fontCache.get(key);
  if (font === undefined) {
    font = `900 ${px}px ${DISPLAY_STACK}`;
    fontCache.set(key, font);
  }
  return font;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface TouchClassList {
  contains(name: string): boolean;
}

/**
 * `main.ts` puts `is-touch` on `<html>` from the pointer media query; its absence means a
 * keyboard/mouse desktop, which must not be told to drag and hold.
 */
export function resolveHintDevice(root?: TouchClassList | null, body?: TouchClassList | null): HintDevice {
  const touch = root?.contains('is-touch') === true || body?.contains('is-touch') === true;
  return touch ? 'touch' : 'keyboard';
}

/** Truncates, never rounds: a displayed time must never be one the car has not set. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return '--:--.--';
  const cs = Math.max(0, Math.floor(seconds * 100 + 1e-6));
  const minutes = Math.floor(cs / 6000);
  const secs = Math.floor(cs / 100) % 60;
  const centis = cs % 100;
  return `${minutes}:${secs.toString().padStart(2, '0')}.${centis.toString().padStart(2, '0')}`;
}

export function formatDelta(delta: number): string {
  if (!Number.isFinite(delta)) return '';
  const centis = Math.round(Math.abs(delta) * 100);
  const sign = centis === 0 ? '+' : delta < 0 ? '−' : '+';
  return `${sign}${(centis / 100).toFixed(2)}`;
}

export function formatPoints(points: number): string {
  if (!Number.isFinite(points)) return '0';
  const whole = Math.max(0, Math.round(points));
  const text = whole.toString();
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (i > 0 && (text.length - i) % 3 === 0) out += ',';
    out += text[i];
  }
  return out;
}

/** The live drift caption: what the slide has banked so far and the combo it rides on. */
export function formatDriftLive(pending: number, combo: number): string {
  return `DRIFT ×${combo}  +${formatPoints(pending)}`;
}

/** Negative is ahead of the PB, so `GHOST −0.42` reads as a gain. */
export function formatGhostGap(gap: number): string {
  return `GHOST ${formatDelta(gap)}`;
}

/** The 10 Hz-cached live gap to the PB ghost, owned by one HUD instance. */
export interface GhostGapMeter {
  /** Gap the tab prints, seconds; null hides it. */
  shown: number | null;
  /** Gap captured at the last refresh, which the next gain is measured against. */
  last: number | null;
  /** `now` (seconds) of the last refresh. */
  at: number;
  /** `now` the last gain pulse started. */
  pulseAt: number;
}

export function createGhostGapMeter(): GhostGapMeter {
  return {
    shown: null,
    last: null,
    at: Number.NEGATIVE_INFINITY,
    pulseAt: Number.NEGATIVE_INFINITY,
  };
}

/**
 * Commits a fresh readout at 10 Hz, holds it in between, and pulses when a refresh took
 * `GHOST_GAIN_PULSE` or more off the ghost. A null gap (no tape, not racing) forgets the
 * comparison, so a restart starts even with the ghost instead of pulsing.
 */
export function updateGhostGapMeter(meter: GhostGapMeter, gap: number | null, now: number): void {
  if (gap === null || !Number.isFinite(gap)) {
    meter.shown = null;
    meter.last = null;
    meter.at = Number.NEGATIVE_INFINITY;
    return;
  }
  // A frame lands on the 10 Hz boundary a hair early in floating point; that refresh counts.
  if (now - meter.at + 1e-9 < GHOST_GAP_PERIOD) return;
  if (meter.last !== null && meter.last - gap >= GHOST_GAIN_PULSE) meter.pulseAt = now;
  meter.shown = gap;
  meter.last = gap;
  meter.at = now;
}

/** A narrator caption: the copy is baked once per string and only its age changes. */
export interface PaceCaptionView {
  /** The lettered line, or '' for nothing to draw. */
  text: string;
  /** Seconds since the caption appeared, for the pop-in. */
  age: number;
}

/**
 * One caption at a time. The note's index is live while `hold` runs down; `shown` keeps
 * a note from being captioned twice in the same run.
 */
export interface PaceCaptionState {
  /** Index into the notes array of the live caption; -1 when none. */
  index: number;
  /** Seconds the live caption still holds. */
  hold: number;
  /** One byte per note: already captioned this run. */
  shown: Uint8Array;
}

export function createPaceCaptionState(count: number): PaceCaptionState {
  return { index: -1, hold: 0, shown: new Uint8Array(Math.max(0, count)) };
}

/** A restart is a new lap, so every note is worth captioning again. */
export function resetPaceCaption(state: PaceCaptionState): void {
  state.index = -1;
  state.hold = 0;
  state.shown.fill(0);
}

const GRADE_COPY = { HAIRPIN: 'HAIRPIN', TIGHT: 'TIGHT', S: 'S-BEND' } as const;

/** The narrator copy for a note, e.g. "HAIRPIN LEFT!". */
export function paceNoteText(note: PaceNote): string {
  return `${GRADE_COPY[note.grade]} ${note.dir === 'L' ? 'LEFT' : 'RIGHT'}!`;
}

/**
 * Reads the road ahead and letters the next note `PACE_LEAD_SECONDS` before its entry.
 * Distance only, at the current speed: a note already captioned this run is skipped, and
 * `dt` also runs the hold down, so the caller can freeze the clock and freeze the caption.
 */
export function updatePaceCaption(
  state: PaceCaptionState,
  notes: readonly PaceNote[],
  length: number,
  s: number,
  speed: number,
  dt: number,
): void {
  if (state.hold > 0) {
    state.hold -= dt;
    if (state.hold > 0) return;
    state.index = -1;
  }
  if (!(speed > PACE_MIN_SPEED) || !(length > 0)) return;

  let next = -1;
  let nextGap = Infinity;
  for (let i = 0; i < notes.length; i++) {
    const gap = (((notes[i]!.s - s) % length) + length) % length;
    if (gap < nextGap) {
      nextGap = gap;
      next = i;
    }
  }
  if (next < 0 || state.shown[next] === 1) return;
  if (nextGap / speed > PACE_LEAD_SECONDS) return;
  state.index = next;
  state.hold = PACE_HOLD_SECONDS;
  state.shown[next] = 1;
}

export interface FinishMarginInput {
  valid: boolean;
  time: number;
  medal: RaceMedal;
  goldSeconds: number;
  silverSeconds: number;
  bronzeSeconds: number;
  /** The PB going into the run; null with no PB. */
  previousBest: number | null;
}

export interface FinishMargin {
  /** One caption line, or '' when the run has no target to report. */
  text: string;
  /** Blue ink when the run reached its target, red when it fell short. */
  faster: boolean;
}

/** A tie within a hundredth of a second is not a margin worth printing. */
const MARGIN_EPS = 0.005;
/** Rounded up, so a run that fell short never prints a margin of zero. */
const MIN_MARGIN = 0.01;

function seconds2(value: number): string {
  return Math.abs(value).toFixed(2);
}

/** Ceils to the next hundredth: the clock floors the run's time, so the gap must not shrink. */
function marginSeconds(gap: number): string {
  return Math.max(MIN_MARGIN, Math.ceil(gap * 100 - 1e-6) / 100).toFixed(2);
}

/** Floors to the hundredth, so a win is never printed wider than it was. */
function wonSeconds(margin: number): string {
  return Math.max(MIN_MARGIN, Math.floor(margin * 100 + 1e-6) / 100).toFixed(2);
}

/**
 * The line under the finish medal: the gap to the next medal up, or — once gold is in —
 * the margin against the PB the run was chasing. A no-medal lap counts to bronze, so a
 * clean but slow first finish reads "−0.93 TO BRONZE", not "−9.87 TO GOLD".
 */
export function finishMargin(input: FinishMarginInput): FinishMargin {
  const { valid, time, medal, goldSeconds, silverSeconds, bronzeSeconds, previousBest } = input;
  if (!valid || !Number.isFinite(time)) {
    return { text: '', faster: false };
  }
  if (medal !== 'gold') {
    const target =
      medal === 'silver'
        ? { seconds: goldSeconds, label: 'GOLD' }
        : medal === 'bronze'
          ? { seconds: silverSeconds, label: 'SILVER' }
          : { seconds: bronzeSeconds, label: 'BRONZE' };
    if (!Number.isFinite(target.seconds)) return { text: '', faster: false };
    const gap = Math.max(0, time - target.seconds);
    return { text: `−${marginSeconds(gap)} TO ${target.label}`, faster: false };
  }
  if (!Number.isFinite(goldSeconds)) return { text: '', faster: false };
  if (previousBest !== null && Number.isFinite(previousBest)) {
    const delta = time - previousBest;
    if (delta < -MARGIN_EPS) return { text: `PB −${seconds2(delta)}`, faster: true };
    if (delta > MARGIN_EPS) return { text: `+${seconds2(delta)} OFF PB`, faster: false };
  }
  return { text: `GOLD BY ${wonSeconds(goldSeconds - time)}`, faster: true };
}

/** The running stage tab, drawn under the timer while a rally runs; '' off the rally. */
export function stageTabText(stage: StageTabView | null): string {
  return stage === null ? '' : formatStageLine(stage.stage, stage.stages);
}

/** The stage the card is reporting, so a rally finish never reads as a lone lap. */
export function formatStageLine(stage: number, stages: number): string {
  return `STAGE ${stage}/${stages}`;
}

/** A finished rally card's stage chip: "FOREST 1:15.69", filled with that stage's medal. */
export function formatStageChip(chip: RallyStageChip): string {
  return `${chip.name.toUpperCase()} ${formatTime(chip.time)}`;
}

/** The running rally total, or the stamp a cut stage leaves in its place. */
export function formatRallyTotal(total: number | null): string {
  return total === null ? 'RALLY VOID' : `RALLY ${formatTime(total)}`;
}

/**
 * The band under the card header. A stage card names the running total and, once there is
 * a PB to split against, its gap at that stage; the rally card's big time already is the
 * total, except when a cut left the rally with none to print.
 */
export function rallyBanner(rally: RallyCardView): string {
  if (rally.total === null) return formatRallyTotal(null);
  if (rally.done) return '';
  const total = formatRallyTotal(rally.total);
  const split = rally.splitDelta;
  return split === null ? total : `${total}  ${formatDelta(split)}`;
}

/** Blue when the split is a gain, red when it is a loss, null for the plain ink of no split. */
export function rallyBannerFaster(rally: RallyCardView): boolean | null {
  if (rally.total === null) return false;
  const split = rally.splitDelta;
  if (split === null || split === 0) return null;
  return split < 0;
}

/** The finish card's foot line: what a tap (or R) does next. */
export function formatFinishAction(rally: RallyCardView | null): string {
  if (rally === null) return 'TAP TO RETRY';
  // A cut stage voids the run, so there is no next stage worth driving.
  if (rally.done || rally.total === null) return 'TAP FOR NEW RALLY';
  return `TAP FOR STAGE ${rally.stage + 1}`;
}

/**
 * The line under the rally medal: the aggregate total against the summed lines, with
 * the PB of the whole stage order as the reference once gold is in.
 */
export function rallyMargin(rally: RallyCardView): FinishMargin {
  const total = rally.total;
  if (total === null) return { text: '', faster: false };
  return finishMargin({
    valid: true,
    time: total,
    medal: rally.medal,
    goldSeconds: rally.medalTimes.gold,
    silverSeconds: rally.medalTimes.silver,
    bronzeSeconds: rally.medalTimes.bronze,
    previousBest: rally.previousBest,
  });
}

/** A finished clean total beats the stored one, or is the order's first. */
export function isRallyBest(rally: RallyCardView): boolean {
  if (!rally.done || rally.total === null) return false;
  return rally.previousBest === null || rally.total < rally.previousBest;
}

function setRect(r: Rect, x: number, y: number, w: number, h: number): Rect {
  r.x = x;
  r.y = y;
  r.w = w;
  r.h = h;
  return r;
}

function createLayout(): RaceHudLayout {
  return {
    portrait: false,
    minimap: { x: 0, y: 0, w: 0, h: 0 },
    reserved: { x: 0, y: 0, w: 0, h: 0 },
    timer: { x: 0, y: 0, w: 0, h: 0 },
    delta: { x: 0, y: 0, w: 0, h: 0 },
    stage: { x: 0, y: 0, w: 0, h: 0 },
    ghost: { x: 0, y: 0, w: 0, h: 0 },
    driftPending: { x: 0, y: 0, w: 0, h: 0 },
    driftTotal: { x: 0, y: 0, w: 0, h: 0 },
    hintSteer: { x: 0, y: 0, w: 0, h: 0 },
    hintGas: { x: 0, y: 0, w: 0, h: 0 },
    hintKeys: { x: 0, y: 0, w: 0, h: 0 },
    pace: { x: 0, y: 0, w: 0, h: 0 },
    finish: { x: 0, y: 0, w: 0, h: 0 },
    cardDrift: { x: 0, y: 0, w: 0, h: 0 },
    cardBest: { x: 0, y: 0, w: 0, h: 0 },
    countdown: { x: 0, y: 0, w: 0, h: 0 },
    countdownSize: 0,
  };
}

/** The central 40% × 40% of the frame the car and the road ahead own during a run. */
function centralBand(w: number, h: number): Rect {
  const bw = w * 0.4;
  const bh = h * 0.4;
  return { x: (w - bw) / 2, y: (h - bh) / 2, w: bw, h: bh };
}

function computeLayout(
  w: number,
  h: number,
  leftHanded: boolean,
  stageTab: boolean,
  out: RaceHudLayout,
): void {
  const short = Math.min(w, h);
  out.portrait = h > w;

  // Mirrors the CSS inset: 22 vmin wide, 72-176, plus its 3 px border all round.
  const panel = clamp(Math.round(short * 0.22), 72, 176);
  const mmW = panel + 6;
  setRect(out.minimap, Math.round((w - mmW) / 2), SAFE_TOP, mmW, Math.round(panel * 0.85) + 6);

  // The top-left slot is free during a run (the stats pill only shows with Debug open), so
  // the timer and its split stack there and the centre column above the car stays empty.
  const timerW = clamp(Math.round(short * 0.3), 104, 150);
  setRect(out.timer, SAFE_X, SAFE_TOP, timerW, 46);
  let stackY = out.timer.y + out.timer.h + 6;
  if (stageTab) {
    setRect(out.stage, SAFE_X, stackY, Math.min(timerW, STAGE_TAB_MAX_W), STAGE_TAB_H);
    stackY = out.stage.y + out.stage.h + 6;
  }
  setRect(out.delta, SAFE_X, stackY, timerW, 26);
  setRect(
    out.ghost,
    SAFE_X,
    out.delta.y + out.delta.h + 6,
    Math.min(timerW, GHOST_TAB_W),
    GHOST_TAB_H,
  );

  const driftW = clamp(Math.round(short * 0.3), 104, 150);
  const titleReserve = out.portrait ? 34 : 0;
  setRect(out.driftTotal, SAFE_X, h - SAFE_X - 28 - titleReserve, driftW, 26);
  // The live caption carries the combo and the points ("DRIFT ×2  +340"), so it is wider.
  setRect(out.driftPending, SAFE_X, out.driftTotal.y - 6 - 26, driftW + 22, 26);

  if (out.portrait) {
    // Portrait stacks the tabs down the right margin at a fixed 80 px width.
    setRect(out.reserved, w - SAFE_X - 80, SAFE_TOP, 80, 150);
  } else {
    // Same reserve the CSS uses: the bar can never reach past the minimap band.
    const bar = Math.max(0, Math.round(w / 2 - mmW / 2 - 16));
    setRect(out.reserved, w - SAFE_X - bar, SAFE_TOP, bar, 72);
  }

  const hintW = Math.min(Math.round(short * 0.34), 190);
  const hintH = 34;
  // The hint band sits at the foot of the frame, but never so high that it clips the
  // central 40% band the car owns (844×390 is the tight case).
  const band = centralBand(w, h);
  const hintY = Math.max(
    Math.round(h - (out.portrait ? 152 : 118)),
    Math.round(band.y + band.h) + 4,
  );
  const leftCx = Math.round(w * 0.27);
  const rightCx = Math.round(w * 0.73);
  setRect(out.hintSteer, Math.round((leftHanded ? rightCx : leftCx) - hintW / 2), hintY, hintW, hintH);
  setRect(out.hintGas, Math.round((leftHanded ? leftCx : rightCx) - hintW / 2), hintY, hintW, hintH);
  const keysLeft = Math.min(out.hintSteer.x, out.hintGas.x);
  const keysRight = Math.max(out.hintSteer.x + out.hintSteer.w, out.hintGas.x + out.hintGas.w);
  // One caption for a device with a keyboard, wide enough for the copy but never a banner.
  const keysW = Math.min(keysRight - keysLeft, Math.round(KEY_HINT.length * 7));
  setRect(out.hintKeys, Math.round((w - keysW) / 2), hintY, keysW, hintH);

  // The pace caption hangs off the top furniture: under the minimap in landscape, under
  // the timer stack in portrait, and never down into the central band the car owns. Kept
  // narrow so it also clears the landscape countdown numeral's right edge.
  const paceW = clamp(Math.round(short * 0.36), 140, 200);
  const paceH = 24;
  const furnitureBottom = out.portrait
    ? Math.max(out.minimap.y + out.minimap.h, out.ghost.y + out.ghost.h)
    : out.minimap.y + out.minimap.h;
  const paceY = Math.min(furnitureBottom + 6, Math.floor(h * 0.3) - paceH);
  setRect(out.pace, Math.round((w - paceW) / 2), Math.max(SAFE_TOP, paceY), paceW, paceH);

  const finishW = Math.min(w - 32, 340);
  const finishH = Math.min(196, h - 32);
  setRect(out.finish, Math.round((w - finishW) / 2), Math.round((h - finishH) / 2), finishW, finishH);

  // Two badges along the card's foot: the run's drift total on the left, the map's
  // stored best on the right, so a run is always measured against something.
  const cardBadgeW = Math.floor((finishW - 26) / 2);
  const cardBadgeY = Math.round(150 - finishH / 2 - 10);
  setRect(out.cardDrift, -cardBadgeW - 4, cardBadgeY, cardBadgeW, 20);
  setRect(out.cardBest, 4, cardBadgeY, cardBadgeW, 20);

  // The countdown used to stamp the car at 55% height. Keep it clear of the 120x80 CSS px
  // hero box at screen centre: upper third in landscape, just above the car in portrait.
  out.countdownSize = Math.round(clamp(short * 0.3, 80, 170) * COUNT_SIZE);
  // Width bounds the widest word ("GO!"), height the numeral's ink; the sprite's transparent
  // padding is not layout.
  const countW = Math.round(out.countdownSize * COUNT_WIDE);
  const countH = out.countdownSize;
  const carTop = Math.round(h / 2 - 40);
  const countBottom = out.portrait
    ? carTop - 16
    : Math.min(carTop - 16, Math.round(h / 3) - 1);
  const countX = out.portrait
    ? Math.round((w - countW) / 2)
    : Math.round(w * 0.28 - countW / 2);
  setRect(out.countdown, countX, Math.max(SAFE_TOP, countBottom - countH), countW, countH);
}

export function layoutRaceHud(
  cssW: number,
  cssH: number,
  leftHanded = false,
  stageTab = false,
): RaceHudLayout {
  const out = createLayout();
  computeLayout(Math.max(1, cssW), Math.max(1, cssH), leftHanded, stageTab, out);
  return out;
}

/** The most stage chips a rally card letters in one row; any beyond the third are dropped. */
const CARD_CHIP_MAX = 3;
const CARD_CHIP_INSET = 13;
const CARD_CHIP_GAP = 6;
const CARD_CHIP_H = 20;

/**
 * Card-local chips along the foot of a finished rally card: one per stage, in one centred
 * row, so the card reports how the rally was won and not just the total. A three-stage
 * rally still fits a 390 px frame, where the card is 340 px wide.
 */
export function cardChipRects(finishW: number, finishH: number, count: number): Rect[] {
  const n = Math.min(CARD_CHIP_MAX, Math.max(0, Math.floor(count)));
  if (n === 0) return [];
  const gap = n > 1 ? CARD_CHIP_GAP : 0;
  const w = Math.floor((finishW - CARD_CHIP_INSET * 2 - gap * (n - 1)) / n);
  const y = Math.round(150 - finishH / 2 - 10);
  const total = w * n + gap * (n - 1);
  const x0 = Math.round(-total / 2);
  const rects: Rect[] = [];
  for (let i = 0; i < n; i++) {
    rects.push({ x: x0 + i * (w + gap), y, w, h: CARD_CHIP_H });
  }
  return rects;
}

/**
 * Every caption the racing phase can draw. The countdown and the finish card are excluded:
 * they own the centre on purpose, in their own phases.
 */
export function racingRects(layout: RaceHudLayout): Rect[] {
  return [
    layout.minimap,
    layout.reserved,
    layout.timer,
    layout.delta,
    layout.stage,
    layout.ghost,
    layout.driftPending,
    layout.driftTotal,
    layout.hintSteer,
    layout.hintGas,
    layout.hintKeys,
    layout.pace,
  ];
}

function popScale(t: number): number {
  if (t < 0.22) return 0.55 + (t / 0.22) * 0.63;
  if (t < 0.6) return 1.18 - ((t - 0.22) / 0.38) * 0.18;
  return 1;
}

/**
 * The grid hold freezes the countdown on its first beat. That digit has already settled
 * at full size, so it stays there instead of shrinking to 55% when the player presses gas.
 */
export function countdownPop(t: number, held: boolean): number {
  return held ? 1 : popScale(t);
}

/** One printed step of the rally card's flourish; two of these are the whole pop. */
export const RALLY_POP_STEP = 0.055;
export const RALLY_POP_HIT = 1.2;
export const RALLY_POP_SETTLE = 1.08;

/**
 * The RALLY FINISH medal pill's gold flourish: a stepped two-frame pop, the same ink-bite
 * character as WHAM!, then rest. A card that did not win the rally never moves, and a
 * pop that is over — or not yet due — leaves the pill at exactly 1.
 */
export function rallyMedalPop(age: number, gold: boolean): number {
  if (!gold || !(age >= 0)) return 1;
  if (age < RALLY_POP_STEP) return RALLY_POP_HIT;
  if (age < RALLY_POP_STEP * 2) return RALLY_POP_SETTLE;
  return 1;
}

/** The waiting grid breathes the gas tab at this rate, so the wait reads as a prompt. */
export const HOLD_PULSE_HZ = 1.5;
const HOLD_PULSE_MAX = 0.06;

/** Never below 1: a shrinking tab reads as a press, not as the grid waiting. */
export function holdPulse(now: number, held: boolean): number {
  if (!held) return 1;
  return 1 + HOLD_PULSE_MAX * (0.5 - 0.5 * Math.cos(TAU * HOLD_PULSE_HZ * now));
}

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

interface Sprite {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
  base: number;
}

const COUNT_FONT = 96;
const COUNT_TILT: Record<string, number> = { '3': -0.022, '2': 0.016, '1': -0.012, 'GO!': -0.02 };

function wordSeed(word: string): number {
  let seed = 0x51f3;
  for (let i = 0; i < word.length; i++) seed = (seed * 33 + word.charCodeAt(i)) >>> 0;
  return seed;
}

/** Both passes use one seed so the ink offset plate sits exactly behind the letters. */
function letterWord(
  c: CanvasRenderingContext2D,
  word: string,
  w: number,
  cy: number,
  seed: number,
  weight: number,
  fill: string,
): void {
  const rng = mulberry32(seed);
  c.font = displayFont(COUNT_FONT);
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.lineWidth = weight;
  c.strokeStyle = INK;
  c.fillStyle = fill;
  const textW = c.measureText(word).width;
  let x = (w - textW) / 2;
  for (const ch of word) {
    const cw = c.measureText(ch).width;
    const jx = (rng() - 0.5) * COUNT_FONT * 0.05;
    const jy = (rng() - 0.5) * COUNT_FONT * 0.05;
    const ja = (rng() - 0.5) * 0.08;
    c.save();
    c.translate(x + cw / 2 + jx, cy + jy);
    c.rotate(ja);
    if (weight > 0) c.strokeText(ch, -cw / 2, 0);
    c.fillText(ch, -cw / 2, 0);
    c.restore();
    x += cw * (0.97 + rng() * 0.05);
  }
}

function bakeWord(word: string, scale: number): Sprite {
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = displayFont(COUNT_FONT);
  const textW = measure.measureText(word).width;
  const w = Math.ceil(textW + COUNT_FONT * 0.5);
  const h = Math.ceil(COUNT_FONT * 1.4);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const c = canvas.getContext('2d')!;
  c.scale(scale, scale);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const seed = wordSeed(word);
  c.save();
  c.translate(5, 6);
  letterWord(c, word, w, h * 0.52, seed, 0, INK);
  c.restore();
  letterWord(c, word, w, h * 0.48, seed, COUNT_FONT * 0.15, PAPER);
  return { canvas, w, h, base: COUNT_FONT };
}

/**
 * Narrator lettering, baked once per string at a large size and scaled down, so a live
 * caption is one blit. The box itself is drawn at the layout's size, like every other tab.
 */
function bakeCaption(text: string, scale: number): Sprite {
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = captionFont(PACE_BAKE, 900);
  const w = Math.ceil(measure.measureText(text).width + PACE_BAKE * 0.4);
  const h = Math.ceil(PACE_BAKE * 1.3);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const c = canvas.getContext('2d')!;
  c.scale(scale, scale);
  c.font = captionFont(PACE_BAKE, 900);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = INK;
  c.fillText(text, w / 2, h * 0.54);
  return { canvas, w, h, base: PACE_BAKE };
}

function medalLabel(medal: RaceMedal): string {
  switch (medal) {
    case 'gold':
      return 'GOLD';
    case 'silver':
      return 'SILVER';
    case 'bronze':
      return 'BRONZE';
    default:
      return 'NO MEDAL';
  }
}

function medalFill(medal: RaceMedal): string {
  switch (medal) {
    case 'gold':
      return TAB;
    case 'silver':
      return SILVER;
    case 'bronze':
      return BRONZE;
    default:
      return PAPER_DIM;
  }
}

export function createRaceHud(ctx: CanvasRenderingContext2D): RaceHud {
  const layout = createLayout();
  let layoutW = 0;
  let layoutH = 0;
  let layoutLeft = false;
  let hintOn = false;
  let leftHanded = false;
  let hintDevice: HintDevice = 'keyboard';

  let bakedScale = 0;
  const words = new Map<string, Sprite>();
  const captions = new Map<string, Sprite>();

  let lastPhase: Race['phase'] | null = null;
  let layoutStage = false;
  let countdownAt = Number.NaN;
  /** Beat number the grid hold froze on; that digit stays settled when it releases. */
  let countdownHeldBeat = 0;
  let splitAt = -Infinity;
  let splitValue = NaN;
  let splitText = '';
  let splitLabel = 'SPLIT';
  let goAt = -Infinity;
  let finishAt = -Infinity;
  let pbAt = -Infinity;
  let bankAt = -Infinity;
  let bankAmount = 0;
  let bankFrom = 0;
  let bankText = '';
  let lostAt = -Infinity;
  let drew = false;

  let cardMargin = '';
  let cardMarginFaster = false;
  let cardDriftKey = -1;
  let cardDriftText = '';
  let cardBestKey = -1;
  let cardBestText = '';

  let timeCs = -1;
  let timeText = '0:00.00';
  let ghostCs = NaN;
  let ghostText = '';
  const ghostMeter = createGhostGapMeter();
  let pbBest: number | null | undefined;
  let pbText = '';
  let pendingKey = -1;
  let pendingText = '';
  let totalKey = -1;
  let totalText = '';
  let stageKey = -1;
  let stageText = '';

  function resetRun(): void {
    splitAt = -Infinity;
    splitValue = NaN;
    splitText = '';
    goAt = -Infinity;
    finishAt = -Infinity;
    pbAt = -Infinity;
    bankAt = -Infinity;
    lostAt = -Infinity;
    countdownAt = Number.NaN;
    countdownHeldBeat = 0;
    timeCs = -1;
    ghostCs = NaN;
    ghostText = '';
    cardMargin = '';
    cardMarginFaster = false;
    cardDriftKey = -1;
    cardDriftText = '';
    cardBestKey = -1;
    cardBestText = '';
  }

  function ensureSprites(dpr: number): void {
    const scale = Math.min(3, Math.max(1, dpr));
    if (Math.abs(scale - bakedScale) < 0.01) return;
    bakedScale = scale;
    words.clear();
    captions.clear();
  }

  function wordFor(word: string): Sprite {
    let sprite = words.get(word);
    if (sprite === undefined) {
      sprite = bakeWord(word, bakedScale);
      words.set(word, sprite);
    }
    return sprite;
  }

  function captionFor(text: string): Sprite {
    let sprite = captions.get(text);
    if (sprite === undefined) {
      sprite = bakeCaption(text, bakedScale);
      captions.set(text, sprite);
    }
    return sprite;
  }

  function timerString(seconds: number): string {
    const cs = Math.max(0, Math.floor(seconds * 100));
    if (cs !== timeCs) {
      timeCs = cs;
      timeText = formatTime(seconds);
    }
    return timeText;
  }

  function beginBox(r: Rect, fill: string, angle: number, scale = 1): void {
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    if (angle !== 0) ctx.rotate(angle);
    if (scale !== 1) ctx.scale(scale, scale);
    const hw = r.w / 2;
    const hh = r.h / 2;
    ctx.fillStyle = INK;
    ctx.fillRect(-hw + 2.5, -hh + 2.5, r.w, r.h);
    ctx.fillStyle = fill;
    ctx.fillRect(-hw, -hh, r.w, r.h);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(-hw + 1, -hh + 1, r.w - 2, r.h - 2);
  }

  function drawLetterWord(word: string, scale: number): void {
    const sprite = wordFor(word);
    const k = (layout.countdownSize / sprite.base) * scale;
    ctx.save();
    ctx.translate(
      layout.countdown.x + layout.countdown.w / 2,
      layout.countdown.y + layout.countdown.h / 2,
    );
    ctx.rotate(COUNT_TILT[word] ?? 0);
    ctx.drawImage(sprite.canvas, (-sprite.w * k) / 2, (-sprite.h * k) / 2, sprite.w * k, sprite.h * k);
    ctx.restore();
    drew = true;
  }

  function drawCountdown(race: RaceView, now: number, beat: number): void {
    if (beat > 0) {
      const elapsed = beat * BEAT - race.countdown;
      const held = beat === countdownHeldBeat;
      if (elapsed < COUNT_POP || held) {
        drawLetterWord(
          beat === 3 ? '3' : beat === 2 ? '2' : '1',
          countdownPop(elapsed / COUNT_POP, held),
        );
      }
    }
    const goAge = now - goAt;
    if (goAge >= 0 && goAge < COUNT_POP) {
      drawLetterWord('GO!', popScale(goAge / COUNT_POP));
    }
  }

  function drawTimer(race: RaceView): void {
    if (pbBest !== race.bestTime) {
      pbBest = race.bestTime;
      pbText = race.bestTime === null ? '' : `PB ${formatTime(race.bestTime)}`;
    }
    const text = timerString(race.time);
    beginBox(layout.timer, TAB, -0.006);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = captionFont(25, 900);
    ctx.fillText(text, 0, pbText ? -6 : 1);
    if (pbText) {
      ctx.font = captionFont(9, 700);
      ctx.fillStyle = '#4a4436';
      ctx.fillText(pbText, 0, 15);
    }
    ctx.restore();
    drew = true;
  }

  function drawStageTab(stage: StageTabView | null): void {
    if (stage === null) return;
    const key = stage.stage * 100 + stage.stages;
    if (key !== stageKey) {
      stageKey = key;
      stageText = stageTabText(stage);
    }
    beginBox(layout.stage, PAPER, -0.012);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = captionFont(11, 900);
    ctx.fillText(stageText, 0, 1);
    ctx.restore();
    drew = true;
  }

  function drawSplit(now: number): void {
    const age = now - splitAt;
    if (!(age >= 0 && age < DELTA_LIFE) || !Number.isFinite(splitValue)) return;
    const faster = splitValue < 0;
    const pop = age < 0.12 ? 1.22 - (age / 0.12) * 0.22 : 1;
    beginBox(layout.delta, faster ? FASTER : SLOWER, faster ? -0.05 : 0.05, pop);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = PAPER;
    ctx.font = captionFont(12, 900);
    ctx.fillText(splitText, 0, 1);
    ctx.restore();
    drew = true;
  }

  function drawGhostGap(now: number): void {
    const gap = ghostMeter.shown;
    if (gap === null) return;
    const cs = Math.round(gap * 100);
    if (cs !== ghostCs) {
      ghostCs = cs;
      ghostText = formatGhostGap(gap);
    }
    const age = now - ghostMeter.pulseAt;
    const pulse =
      age >= 0 && age < GHOST_PULSE_SECONDS
        ? 1 + 0.18 * Math.sin((Math.PI * age) / GHOST_PULSE_SECONDS)
        : 1;
    beginBox(layout.ghost, PAPER, 0.014, pulse);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Behind the tape is a loss, so the lettering takes the red ink; paper stock either way.
    ctx.fillStyle = gap > MARGIN_EPS ? SLOWER : INK;
    ctx.font = captionFont(12, 900);
    ctx.fillText(ghostText, 0, 1);
    ctx.restore();
    drew = true;
  }

  function drawPace(pace: PaceCaptionView | null | undefined): void {
    if (!pace || pace.text === '') return;
    const age = Math.max(0, pace.age);
    const scale = age < 0.14 ? 0.9 + (age / 0.14) * 0.1 : 1;
    beginBox(layout.pace, PAPER, -0.008, scale);
    const sprite = captionFor(pace.text);
    const k = PACE_FONT / sprite.base;
    ctx.drawImage(sprite.canvas, (-sprite.w * k) / 2, (-sprite.h * k) / 2, sprite.w * k, sprite.h * k);
    ctx.restore();
    drew = true;
  }

  function drawDrift(race: RaceView, now: number): void {
    if (race.driftPending > 0) {
      const key = Math.round(race.driftPending) * 10 + race.driftCombo;
      if (key !== pendingKey) {
        pendingKey = key;
        pendingText = formatDriftLive(race.driftPending, race.driftCombo);
      }
      beginBox(layout.driftPending, PAPER, -0.01);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = INK;
      ctx.font = captionFont(12, 900);
      ctx.fillText(pendingText, 0, 1);
      ctx.restore();
      drew = true;
    }

    const bankT = (now - bankAt) / BANK_LIFE;
    const animating = bankT >= 0 && bankT < 1;
    const total = race.driftScore;
    if (total > 0 || animating) {
      const shown = animating ? bankFrom + (total - bankFrom) * easeOutCubic(bankT) : total;
      const key = Math.round(shown);
      if (key !== totalKey) {
        totalKey = key;
        totalText = `DRIFT ${formatPoints(shown)}`;
      }
      const scale = animating ? 1.16 - 0.16 * bankT : 1;
      beginBox(layout.driftTotal, TAB, 0.01, scale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = INK;
      ctx.font = captionFont(13, 900);
      ctx.fillText(totalText, 0, 1);
      ctx.restore();
      drew = true;
    }

    if (animating && bankAmount > 0) {
      const e = easeOutCubic(bankT);
      const fx = layout.driftPending.x + layout.driftPending.w / 2;
      const fy = layout.driftPending.y + layout.driftPending.h / 2;
      const tx = layout.driftTotal.x + layout.driftTotal.w / 2;
      const ty = layout.driftTotal.y + layout.driftTotal.h / 2;
      const x = fx + (tx - fx) * e;
      const y = fy + (ty - fy) * e - Math.sin(Math.PI * bankT) * 18;
      const scale = 0.85 + Math.sin(Math.PI * bankT) * 0.28;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.fillStyle = INK;
      ctx.fillRect(-34, -12.5, 68, 26);
      ctx.fillStyle = TAB;
      ctx.fillRect(-36, -14, 68, 26);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.strokeRect(-35, -13, 66, 24);
      ctx.fillStyle = INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = captionFont(11, 900);
      ctx.fillText(bankText, -2, 0);
      ctx.restore();
      drew = true;
    }

    if (now - lostAt < LOST_LIFE) {
      beginBox(layout.driftPending, PAPER, -0.04);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = SLOWER;
      ctx.font = captionFont(14, 900);
      ctx.fillText('LOST!', 0, 1);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-28, 1);
      ctx.lineTo(28, -1.5);
      ctx.stroke();
      ctx.restore();
      drew = true;
    }
  }

  function drawBadge(
    cx: number,
    cy: number,
    w: number,
    h: number,
    fill: string,
    label: string,
    angle: number,
    ink: string,
    fontPx = 13,
    scale = 1,
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    if (scale !== 1) ctx.scale(scale, scale);
    ctx.fillStyle = INK;
    ctx.fillRect(-w / 2 + 2.5, -h / 2 + 2.5, w, h);
    ctx.fillStyle = fill;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = captionFont(fontPx, 900);
    ctx.fillText(label, 0, 1);
    ctx.restore();
  }

  function snapshotFinish(race: RaceView): void {
    const margin = finishMargin({
      valid: race.valid,
      time: race.time,
      medal: race.medal,
      goldSeconds: race.medalTimes.gold,
      silverSeconds: race.medalTimes.silver,
      bronzeSeconds: race.medalTimes.bronze,
      previousBest: race.previousBest,
    });
    cardMargin = margin.text;
    cardMarginFaster = margin.faster;
  }

  function drawFinish(race: RaceView, now: number, rally: RallyCardView | null): void {
    const r = layout.finish;
    const age = now - finishAt;
    const scale = age >= 0 && age < 0.22 ? 0.96 + (age / 0.22) * 0.04 : 1;
    beginBox(r, PAPER, -0.008, scale);
    const hw = r.w / 2;
    const hh = r.h / 2;
    ctx.fillStyle = INK;
    ctx.fillRect(-hw + 2, -hh + 2, r.w - 4, 26);
    ctx.fillStyle = PAPER;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = captionFont(11, 900);
    ctx.fillText(rally?.done ? 'RALLY FINISH' : 'FINISH', 0, -hh + 15);
    const newBest = rally?.done ? isRallyBest(rally) : Number.isFinite(pbAt);
    if (newBest) {
      ctx.textAlign = 'right';
      ctx.fillStyle = TAB;
      ctx.font = captionFont(9, 900);
      ctx.fillText('NEW BEST!', hw - 10, -hh + 15);
    }
    if (rally) {
      // The header carries the stage number so the card never reads as a lone lap.
      ctx.textAlign = 'left';
      ctx.fillStyle = TAB;
      ctx.font = captionFont(9, 900);
      ctx.fillText(formatStageLine(rally.stage, rally.stages), -hw + 10, -hh + 15);
      const banner = rallyBanner(rally);
      if (banner) {
        const faster = rallyBannerFaster(rally);
        ctx.textAlign = 'center';
        ctx.fillStyle = faster === null ? INK : faster ? FASTER : SLOWER;
        ctx.font = captionFont(10, 900);
        ctx.fillText(banner, 0, -hh + 44);
      }
    }
    ctx.textAlign = 'center';

    // The last stage reports the whole rally; earlier stages report the stage they ran.
    const final = rally !== null && rally.done ? rally : null;
    const finalTotal = final ? final.total : null;
    const cut = final ? finalTotal === null : !race.valid;
    if (cut) {
      ctx.fillStyle = SLOWER;
      ctx.font = displayFont(30);
      ctx.fillText('CUT!', 0, -hh + 74);
      ctx.fillStyle = INK;
      ctx.font = captionFont(13, 900);
      ctx.fillText('NO TIME', 0, -hh + 108);
    } else {
      const medal = final ? final.medal : race.medal;
      const margin = final ? rallyMargin(final) : { text: cardMargin, faster: cardMarginFaster };
      const flourish =
        final !== null && final.total !== null ? rallyMedalPop(age, medal === 'gold') : 1;
      ctx.fillStyle = INK;
      ctx.font = displayFont(30);
      ctx.fillText(timerString(final ? (finalTotal ?? 0) : race.time), 0, -hh + 70);
      drawBadge(
        0,
        -hh + 106,
        132,
        26,
        medalFill(medal),
        medalLabel(medal),
        -0.015,
        INK,
        13,
        flourish,
      );
      if (margin.text) {
        ctx.fillStyle = margin.faster ? FASTER : SLOWER;
        ctx.font = captionFont(11, 900);
        ctx.fillText(margin.text, 0, -hh + 130);
      }
    }

    const stages = rally?.done ? rally.stageChips : null;
    if (stages !== null && stages.length > 0) {
      // A finished rally tells its own story: one chip per stage, filled with that
      // stage's medal, so the card never borrows the desert map's drift best for a figure.
      const rects = cardChipRects(r.w, r.h, stages.length);
      for (let i = 0; i < rects.length; i++) {
        const stage = stages[i]!;
        const rect = rects[i]!;
        drawBadge(
          rect.x + rect.w / 2,
          rect.y + rect.h / 2,
          rect.w,
          rect.h,
          medalFill(stage.medal),
          formatStageChip(stage),
          (i % 2 === 0 ? -1 : 1) * 0.012,
          INK,
          10,
        );
      }
    } else {
      // The run's drift total beside the map's best, so the next run has a target.
      const run = Math.round(race.driftScore);
      const best = Math.round(race.bestDrift);
      const showRun = run > 0 && run !== best;
      const showBest = best > 0;
      if (run !== cardDriftKey) {
        cardDriftKey = run;
        cardDriftText = `DRIFT ${formatPoints(run)}`;
      }
      if (best !== cardBestKey) {
        cardBestKey = best;
        cardBestText = `BEST DRIFT ${formatPoints(best)}`;
      }
      const freshBest = race.valid && run > Math.round(race.previousBestDrift);
      const badgeY = layout.cardBest.y + layout.cardBest.h / 2;
      if (showRun && showBest) {
        drawBadge(
          layout.cardDrift.x + layout.cardDrift.w / 2,
          badgeY,
          layout.cardDrift.w,
          layout.cardDrift.h,
          PAPER_DIM,
          cardDriftText,
          -0.012,
          INK,
          10,
        );
        drawBadge(
          layout.cardBest.x + layout.cardBest.w / 2,
          badgeY,
          layout.cardBest.w,
          layout.cardBest.h,
          freshBest ? TAB : PAPER_DIM,
          cardBestText,
          0.012,
          INK,
          10,
        );
      } else if (showBest || showRun) {
        drawBadge(
          0,
          badgeY,
          layout.cardBest.w + 8,
          layout.cardBest.h,
          showBest ? (freshBest ? TAB : PAPER_DIM) : PAPER_DIM,
          showBest ? cardBestText : cardDriftText,
          0.012,
          INK,
          10,
        );
      }
    }

    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-hw + 20, hh - 30);
    ctx.lineTo(hw - 20, hh - 30);
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = captionFont(9, 800);
    ctx.textAlign = 'center';
    ctx.fillText(formatFinishAction(rally), 0, hh - 15);
    ctx.restore();
    drew = true;
  }

  function drawHints(now: number, held: boolean): void {
    const scale = holdPulse(now, held);
    if (hintDevice === 'keyboard') {
      beginBox(layout.hintKeys, PAPER, -0.006, scale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = INK;
      let px = 12;
      ctx.font = captionFont(px, 900);
      const textW = ctx.measureText(KEY_HINT).width;
      if (textW > layout.hintKeys.w - 14) {
        px = Math.max(9, Math.floor((px * (layout.hintKeys.w - 14)) / Math.max(1, textW)));
        ctx.font = captionFont(px, 900);
      }
      ctx.fillText(KEY_HINT, 0, 1);
      ctx.restore();
      drew = true;
      return;
    }
    beginBox(layout.hintSteer, PAPER, -0.012);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = captionFont(10, 900);
    ctx.fillText('DRAG TO STEER', 0, 1);
    ctx.restore();
    beginBox(layout.hintGas, TAB, 0.014, scale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = captionFont(10, 900);
    ctx.fillText('HOLD FOR GAS', 0, 1);
    ctx.restore();
    drew = true;
  }

  function drawTouch(input: TouchView): void {
    const anchor = input.steerAnchor;
    const pos = input.steerPos;
    const gas = input.gasPos;
    ctx.globalAlpha = 0.82;
    ctx.strokeStyle = INK;
    if (anchor && pos) {
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, 10, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = PAPER;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 6, 0, TAU);
      ctx.fill();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 4.2, 0, TAU);
      ctx.fill();
      drew = true;
    }
    if (gas) {
      const radius = clamp(Math.min(layoutW, layoutH) * 0.055, 19, 26);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(gas.x, gas.y, radius, 0, TAU);
      ctx.stroke();
      const powered = clamp(input.throttle, 0, 1);
      if (powered > 0) {
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(gas.x, gas.y, radius - 5, -Math.PI / 2, -Math.PI / 2 + TAU * powered);
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = captionFont(8, 900);
      ctx.lineWidth = 3;
      ctx.strokeStyle = PAPER;
      ctx.strokeText('GAS', gas.x, gas.y + 0.5);
      ctx.fillStyle = INK;
      ctx.fillText('GAS', gas.x, gas.y + 0.5);
      drew = true;
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = INK;
  }

  return {
    showHint(on, handed, mode) {
      hintOn = on;
      if (handed !== undefined) leftHanded = handed;
      if (!on) return;
      // Re-read the device every time the hint returns (the class can appear after boot on
      // a hybrid device), unless the caller pins a mode explicitly.
      hintDevice =
        mode ??
        (typeof document === 'undefined'
          ? 'touch'
          : resolveHintDevice(document.documentElement?.classList, document.body?.classList));
    },
    draw(
      race,
      input,
      cssW,
      cssH,
      dpr,
      now,
      ghostGap = null,
      pace = null,
      held = false,
      rally = null,
      stage = null,
    ) {
      if (!(cssW > 0) || !(cssH > 0) || !Number.isFinite(now)) return false;
      const stageOn = stage !== null;
      if (cssW !== layoutW || cssH !== layoutH || leftHanded !== layoutLeft || stageOn !== layoutStage) {
        layoutW = cssW;
        layoutH = cssH;
        layoutLeft = leftHanded;
        layoutStage = stageOn;
        computeLayout(cssW, cssH, leftHanded, stageOn, layout);
      }
      drew = false;

      const phase = race.phase;
      updateGhostGapMeter(ghostMeter, phase === 'racing' ? ghostGap : null, now);
      if (phase !== lastPhase) {
        lastPhase = phase;
        if (phase === 'countdown') resetRun();
        if (phase === 'finished' && !Number.isFinite(finishAt)) {
          finishAt = now;
          snapshotFinish(race);
        }
      }

      let event = race.events.poll();
      while (event !== null) {
        const value = event.value;
        switch (event.type) {
          case 'go':
            goAt = now;
            break;
          case 'split':
            splitAt = now;
            splitValue = value;
            // The HUD labels the reference so "GOLD" never reads as a PB delta.
            splitLabel = race.bestTime === null ? 'GOLD' : 'SPLIT';
            splitText = Number.isFinite(value) ? `${splitLabel} ${formatDelta(value)}` : '';
            break;
          case 'driftBanked':
            bankAt = now;
            bankAmount = value;
            bankFrom = Math.max(0, race.driftScore - value);
            bankText = `+${formatPoints(value)}`;
            break;
          case 'driftLost':
            lostAt = now;
            break;
          case 'finish':
            finishAt = now;
            snapshotFinish(race);
            break;
          case 'pb':
            pbAt = now;
            break;
          case 'reset':
            resetRun();
            break;
          default:
            break;
        }
        event = race.events.poll();
      }

      ensureSprites(dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // The grid hold freezes the countdown at its first value: remember that beat so its
      // digit stays at full size instead of shrinking back into the pop when gas is pressed.
      let countdownBeat = 0;
      if (phase === 'countdown' && race.countdown > 0) {
        countdownBeat = Math.min(3, Math.max(1, Math.ceil((race.countdown - 1e-6) / BEAT)));
        const frozen = race.countdown === countdownAt;
        countdownAt = race.countdown;
        if (frozen) countdownHeldBeat = countdownBeat;
        else if (countdownBeat !== countdownHeldBeat) countdownHeldBeat = 0;
      } else {
        countdownAt = Number.NaN;
        countdownHeldBeat = 0;
      }

      drawCountdown(race, now, countdownBeat);
      if (phase === 'racing') drawTimer(race);
      if (phase !== 'finished') drawStageTab(stage);
      drawSplit(now);
      if (phase === 'racing') drawGhostGap(now);
      if (phase !== 'finished') drawPace(pace);
      // The finish card reports the banked total itself; the live tabs would double it.
      if (phase !== 'finished') drawDrift(race, now);
      if (hintOn && phase !== 'finished') drawHints(now, held);
      if (input.touchActive && phase !== 'finished') drawTouch(input);
      if (phase === 'finished') drawFinish(race, now, rally);

      ctx.globalAlpha = 1;
      return drew;
    },
  };
}
