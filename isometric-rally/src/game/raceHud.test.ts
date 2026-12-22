import { describe, expect, it } from 'vitest';
import type { PaceNote } from './paceNotes';
import {
  GHOST_GAP_HZ,
  KEY_HINT,
  PACE_HOLD_SECONDS,
  createGhostGapMeter,
  createPaceCaptionState,
  countdownPop,
  finishMargin,
  formatDelta,
  formatDriftLive,
  formatFinishAction,
  formatGhostGap,
  formatPoints,
  formatRallyTotal,
  formatStageChip,
  formatStageLine,
  formatTime,
  HOLD_PULSE_HZ,
  holdPulse,
  isRallyBest,
  layoutRaceHud,
  paceNoteText,
  racingRects,
  RALLY_POP_HIT,
  RALLY_POP_SETTLE,
  RALLY_POP_STEP,
  rallyBanner,
  rallyBannerFaster,
  rallyMargin,
  rallyMedalPop,
  cardChipRects,
  resetPaceCaption,
  resolveHintDevice,
  stageTabText,
  updateGhostGapMeter,
  updatePaceCaption,
  type RallyCardView,
  type Rect,
} from './raceHud';

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function inside(r: Rect, w: number, h: number): boolean {
  return r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;
}

function centreX(r: Rect): number {
  return r.x + r.w / 2;
}

describe('formatTime', () => {
  it('prints M:SS.cc, truncating rather than rounding', () => {
    expect(formatTime(0)).toBe('0:00.00');
    expect(formatTime(3.456)).toBe('0:03.45');
    expect(formatTime(59.999)).toBe('0:59.99');
    expect(formatTime(63.999)).toBe('1:03.99');
    expect(formatTime(600)).toBe('10:00.00');
    expect(formatTime(0.07)).toBe('0:00.07');
    expect(formatTime(1.005)).toBe('0:01.00');
  });

  it('has a placeholder for a missing time', () => {
    expect(formatTime(Number.NaN)).toBe('--:--.--');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('--:--.--');
    expect(formatTime(-2)).toBe('0:00.00');
  });
});

describe('formatDelta', () => {
  it('signs the split with a comic minus sign', () => {
    expect(formatDelta(0.42)).toBe('+0.42');
    expect(formatDelta(-0.42)).toBe('−0.42');
    expect(formatDelta(0)).toBe('+0.00');
    expect(formatDelta(-0.004)).toBe('+0.00');
    expect(formatDelta(1.239)).toBe('+1.24');
    expect(formatDelta(-1.239)).toBe('−1.24');
  });

  it('returns nothing for a missing reference', () => {
    expect(formatDelta(Number.NaN)).toBe('');
    expect(formatDelta(Number.NEGATIVE_INFINITY)).toBe('');
  });
});

describe('formatPoints', () => {
  it('groups whole drift points', () => {
    expect(formatPoints(0)).toBe('0');
    expect(formatPoints(42.6)).toBe('43');
    expect(formatPoints(1240)).toBe('1,240');
    expect(formatPoints(1234567)).toBe('1,234,567');
    expect(formatPoints(Number.NaN)).toBe('0');
  });
});

describe('formatDriftLive', () => {
  it('shows the running total and the combo it rides on', () => {
    expect(formatDriftLive(340, 2)).toBe('DRIFT ×2  +340');
    expect(formatDriftLive(12340, 5)).toBe('DRIFT ×5  +12,340');
    expect(formatDriftLive(0, 1)).toBe('DRIFT ×1  +0');
  });

  it('fits its caption box at the widest copy', () => {
    const widest = formatDriftLive(123456, 5);
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      // ~0.55 em a character for condensed caps at 12 px, plus the box's padding.
      expect(layout.driftPending.w).toBeGreaterThanOrEqual(widest.length * 12 * 0.55 + 12);
    }
  });
});

describe('formatGhostGap', () => {
  it('labels the live gap to the PB ghost', () => {
    expect(formatGhostGap(-0.42)).toBe('GHOST −0.42');
    expect(formatGhostGap(1.1)).toBe('GHOST +1.10');
    expect(formatGhostGap(0)).toBe('GHOST +0.00');
    expect(formatGhostGap(-1.239)).toBe('GHOST −1.24');
  });
});

describe('the ghost gap meter', () => {
  it('holds the readout between 10 Hz refreshes', () => {
    const meter = createGhostGapMeter();
    updateGhostGapMeter(meter, -0.1, 10);
    expect(meter.shown).toBe(-0.1);
    updateGhostGapMeter(meter, -0.2, 10 + 1 / GHOST_GAP_HZ / 2);
    expect(meter.shown).toBe(-0.1);
    updateGhostGapMeter(meter, -0.2, 10 + 1 / GHOST_GAP_HZ);
    expect(meter.shown).toBe(-0.2);
  });

  it('pulses when a refresh finds the player 0.25 s up on the ghost', () => {
    const meter = createGhostGapMeter();
    updateGhostGapMeter(meter, 1.0, 5);
    expect(meter.pulseAt).toBe(Number.NEGATIVE_INFINITY);
    updateGhostGapMeter(meter, 0.75, 5.1);
    expect(meter.pulseAt).toBe(5.1);
    // The next refresh gains nothing new, so the pulse is not restarted.
    updateGhostGapMeter(meter, 0.7, 5.2);
    expect(meter.pulseAt).toBe(5.1);
  });

  it('does not pulse for a small gain or for losing ground', () => {
    const meter = createGhostGapMeter();
    updateGhostGapMeter(meter, 1.0, 5);
    updateGhostGapMeter(meter, 0.76, 5.1);
    expect(meter.pulseAt).toBe(Number.NEGATIVE_INFINITY);
    updateGhostGapMeter(meter, 2.5, 5.2);
    expect(meter.pulseAt).toBe(Number.NEGATIVE_INFINITY);
  });

  it('hides and forgets the readout whenever there is no tape', () => {
    const meter = createGhostGapMeter();
    updateGhostGapMeter(meter, 1.0, 5);
    updateGhostGapMeter(meter, null, 6);
    expect(meter.shown).toBeNull();
    // A fresh tape starts a fresh comparison, not a pulse against the old one.
    updateGhostGapMeter(meter, 0.2, 7);
    expect(meter.shown).toBe(0.2);
    expect(meter.pulseAt).toBe(Number.NEGATIVE_INFINITY);
  });

  it('ignores a refresh that is not a number', () => {
    const meter = createGhostGapMeter();
    updateGhostGapMeter(meter, 1.0, 5);
    updateGhostGapMeter(meter, Number.NaN, 5.1);
    expect(meter.shown).toBeNull();
  });
});

describe('finishMargin', () => {
  // The round-5 lines: forest gold 76.53, silver 80.03, bronze 85.47.
  const lines = { goldSeconds: 76.53, silverSeconds: 80.03, bronzeSeconds: 85.47 };
  const margin = (
    time: number,
    medal: 'gold' | 'silver' | 'bronze' | null,
    previousBest: number | null = null,
  ) => finishMargin({ valid: true, time, medal, ...lines, previousBest });

  it('counts down to bronze when the run earned no medal', () => {
    // The reviewer's careful lap: clean, but 0.93 s short of bronze and 9.87 s short of gold.
    expect(margin(86.4, null)).toEqual({ text: '−0.93 TO BRONZE', faster: false });
  });

  it('counts down to the next medal up, not always to gold', () => {
    expect(margin(81.23, 'bronze')).toEqual({ text: '−1.20 TO SILVER', faster: false });
    expect(margin(78.4, 'silver')).toEqual({ text: '−1.87 TO GOLD', faster: false });
  });

  it('gives the margin under gold when it is the first gold', () => {
    expect(margin(75.6, 'gold')).toEqual({ text: 'GOLD BY 0.93', faster: true });
  });

  it('measures a gold run against the PB it replaced', () => {
    expect(margin(79.6, 'gold', 80)).toEqual({ text: 'PB −0.40', faster: true });
  });

  it('shows the gap to a gold PB the run did not beat', () => {
    expect(margin(75.53, 'gold', 75.2)).toEqual({ text: '+0.33 OFF PB', faster: false });
  });

  it('never prints a zero gap to the next medal, and ceils a real one', () => {
    const near = { goldSeconds: 79, silverSeconds: 83, bronzeSeconds: 88 };
    const at = (time: number, medal: 'silver' | 'bronze' | null) =>
      finishMargin({ valid: true, time, medal, ...near, previousBest: null });
    expect(at(79.004, 'silver')).toEqual({ text: '−0.01 TO GOLD', faster: false });
    expect(at(79.0001, 'silver').text).toBe('−0.01 TO GOLD');
    expect(at(83.4, 'bronze').text).toBe('−0.40 TO SILVER');
    // 83.41 is 0.41 s short, not 0.40: a displayed margin never flatters the run.
    expect(at(83.41, 'bronze').text).toBe('−0.41 TO SILVER');
    expect(at(88.41, null).text).toBe('−0.41 TO BRONZE');
  });

  it('says nothing about a run with no time on the board', () => {
    expect(finishMargin({ valid: false, time: 70, medal: null, ...lines, previousBest: null }).text).toBe(
      '',
    );
    expect(finishMargin({ valid: true, time: Number.NaN, medal: null, ...lines, previousBest: null }).text).toBe(
      '',
    );
  });
});

describe('the rally card', () => {
  // Summed forest + desert pars, to keep the arithmetic obvious: gold 150, silver 155, bronze 165.
  const lines = { gold: 150, silver: 155, bronze: 165 };
  const view = (over: Partial<RallyCardView> = {}): RallyCardView => ({
    stage: 1,
    stages: 2,
    total: 153,
    done: false,
    medal: null,
    medalTimes: lines,
    previousBest: null,
    splitDelta: null,
    stageChips: [],
    ...over,
  });

  it('letters the stage number and the running total', () => {
    expect(formatStageLine(1, 2)).toBe('STAGE 1/2');
    expect(formatStageLine(2, 2)).toBe('STAGE 2/2');
    // Same truncation as the race clock: a displayed total is never one the car has not set.
    expect(formatRallyTotal(83.456)).toBe('RALLY 1:23.45');
    expect(formatRallyTotal(0)).toBe('RALLY 0:00.00');
  });

  it('stamps RALLY VOID after a cut stage, and the run ends there', () => {
    expect(formatRallyTotal(null)).toBe('RALLY VOID');
    expect(rallyBanner(view({ stage: 1, total: 80 }))).toBe('RALLY 1:20.00');
    expect(rallyBanner(view({ stage: 1, total: null }))).toBe('RALLY VOID');
    // The rally card's big time is the total, so the band repeats it only when it is void.
    expect(rallyBanner(view({ stage: 2, total: 153, done: true }))).toBe('');
    expect(rallyBanner(view({ stage: 2, total: null, done: true }))).toBe('RALLY VOID');
    // A cut stage voids the run, so the card offers a fresh rally instead of the next stage.
    expect(formatFinishAction(view({ stage: 1, total: null }))).toBe('TAP FOR NEW RALLY');
  });

  it('adds the split against the best total to the banner', () => {
    expect(rallyBanner(view({ total: 78.45, splitDelta: 2.76 }))).toBe('RALLY 1:18.45  +2.76');
    expect(rallyBanner(view({ total: 75.29, splitDelta: -0.4 }))).toBe('RALLY 1:15.29  −0.40');
    // No PB to split against: the banner is the bare total, as before.
    expect(rallyBanner(view({ total: 78.45, splitDelta: null }))).toBe('RALLY 1:18.45');
  });

  it('inks the split blue when it is a gain and red when it is a loss', () => {
    expect(rallyBannerFaster(view({ splitDelta: -0.4 }))).toBe(true);
    expect(rallyBannerFaster(view({ splitDelta: 2.76 }))).toBe(false);
    expect(rallyBannerFaster(view({ splitDelta: 0 }))).toBe(null);
    // A void stage is red whatever the split; no split at all takes the plain ink.
    expect(rallyBannerFaster(view({ total: null, splitDelta: null }))).toBe(false);
    expect(rallyBannerFaster(view({ splitDelta: null }))).toBe(null);
  });

  it('measures the total against the summed medal lines', () => {
    // The rally's own lines, not the forest's or the desert's.
    expect(rallyMargin(view({ total: 153, medal: 'silver' }))).toEqual({
      text: '−3.00 TO GOLD',
      faster: false,
    });
    expect(rallyMargin(view({ total: 160, medal: 'bronze' })).text).toBe('−5.00 TO SILVER');
    expect(rallyMargin(view({ total: 170, medal: null })).text).toBe('−5.00 TO BRONZE');
    expect(rallyMargin(view({ total: 149, medal: 'gold' }))).toEqual({
      text: 'GOLD BY 1.00',
      faster: true,
    });
    // A gold rally that beat the stored total reports the PB it took.
    expect(rallyMargin(view({ total: 149, medal: 'gold', previousBest: 152 }))).toEqual({
      text: 'PB −3.00',
      faster: true,
    });
    expect(rallyMargin(view({ total: null, done: true }))).toEqual({ text: '', faster: false });
  });

  it('shows NEW BEST! only on a finished clean total that beat the order', () => {
    expect(isRallyBest(view({ done: true, total: 149, previousBest: 152 }))).toBe(true);
    expect(isRallyBest(view({ done: true, total: 149, previousBest: null }))).toBe(true);
    expect(isRallyBest(view({ done: true, total: 153, previousBest: 152 }))).toBe(false);
    // A stage finish is not a rally total, and a cut rally sets no record.
    expect(isRallyBest(view({ done: false, total: 149, previousBest: null }))).toBe(false);
    expect(isRallyBest(view({ done: true, total: null, previousBest: null }))).toBe(false);
  });

  it('tells the player what a tap or R does next', () => {
    expect(formatFinishAction(null)).toBe('TAP TO RETRY');
    expect(formatFinishAction(view({ stage: 1 }))).toBe('TAP FOR STAGE 2');
    expect(formatFinishAction(view({ stage: 2, stages: 3 }))).toBe('TAP FOR STAGE 3');
    expect(formatFinishAction(view({ stage: 2, done: true }))).toBe('TAP FOR NEW RALLY');
  });

  it('ends the rally run when a stage was cut', () => {
    expect(formatFinishAction(view({ stage: 1, total: null }))).toBe('TAP FOR NEW RALLY');
    expect(formatFinishAction(view({ stage: 2, total: null, done: true }))).toBe('TAP FOR NEW RALLY');
    // A clean stage of a longer rally still walks on.
    expect(formatFinishAction(view({ stage: 1, stages: 3, total: 80 }))).toBe('TAP FOR STAGE 2');
  });

  it('letters each stage chip with its short name and time', () => {
    expect(formatStageChip({ name: 'forest', time: 75.69, medal: 'gold' })).toBe('FOREST 1:15.69');
    expect(formatStageChip({ name: 'DESERT', time: 72.78, medal: 'silver' })).toBe('DESERT 1:12.78');
    expect(formatStageChip({ name: 'alpine', time: 123.4, medal: null })).toBe('ALPINE 2:03.40');
  });

  it('fits three stage chips across a 390 px screen', () => {
    for (const [w, h] of [
      [390, 844],
      [844, 390],
    ] as [number, number][]) {
      const card = layoutRaceHud(w, h).finish;
      const chips = cardChipRects(card.w, card.h, 3);
      expect(chips, `${w}x${h} chip count`).toHaveLength(3);
      // The widest realistic chip: a six-letter stage name and a four-minute time.
      const widest = formatStageChip({ name: 'ALPINE', time: 240.12, medal: 'bronze' });
      const cx = card.x + card.w / 2;
      const cy = card.y + card.h / 2;
      for (const chip of chips) {
        expect(chip.w, `${w}x${h} chip width`).toBeGreaterThanOrEqual(widest.length * 10 * 0.55 + 8);
        expect(chip.x + chip.w, `${w}x${h} chip starts inside`).toBeLessThanOrEqual(card.w / 2);
        expect(chip.x, `${w}x${h} chip ends inside`).toBeGreaterThanOrEqual(-card.w / 2);
        expect(chip.y).toBe(chips[0]!.y);
        // Above the "TAP FOR NEW RALLY" rule at the card's foot.
        expect(chip.y + chip.h, `${w}x${h} chip over the rule`).toBeLessThanOrEqual(card.h / 2 - 30);
        expect(cx + chip.x).toBeGreaterThanOrEqual(card.x);
        expect(cy + chip.y).toBeGreaterThanOrEqual(card.y);
      }
      for (let i = 1; i < chips.length; i++) {
        expect(chips[i - 1]!.x + chips[i - 1]!.w).toBeLessThanOrEqual(chips[i]!.x);
      }
    }
  });

  it('collapses to one chip for a one-stage rally and caps the row at three', () => {
    const card = layoutRaceHud(390, 844).finish;
    expect(cardChipRects(card.w, card.h, 1)).toHaveLength(1);
    expect(cardChipRects(card.w, card.h, 0)).toHaveLength(0);
    // Never more than the card can letter.
    expect(cardChipRects(card.w, card.h, 6)).toHaveLength(3);
  });

  it('letters a finished three-stage rally as a 3/3 card with three chips', () => {
    const three = view({
      stage: 3,
      stages: 3,
      total: 228.1,
      done: true,
      medal: 'silver',
      stageChips: [
        { name: 'FOREST', time: 75.69, medal: 'gold' },
        { name: 'DESERT', time: 72.78, medal: 'silver' },
        { name: 'ALPINE', time: 75.62, medal: 'bronze' },
      ],
    });
    expect(formatStageLine(three.stage, three.stages)).toBe('STAGE 3/3');
    expect(three.stageChips.map(formatStageChip)).toEqual([
      'FOREST 1:15.69',
      'DESERT 1:12.78',
      'ALPINE 1:15.62',
    ]);
    // The big time is the total, so the band stays empty on a clean finish.
    expect(rallyBanner(three)).toBe('');
    expect(formatFinishAction(three)).toBe('TAP FOR NEW RALLY');

    for (const [w, h] of [
      [390, 844],
      [844, 390],
    ] as [number, number][]) {
      const finish = layoutRaceHud(w, h).finish;
      const chips = cardChipRects(finish.w, finish.h, three.stageChips.length);
      expect(chips, `${w}x${h} chip count`).toHaveLength(3);
      const cx = finish.x + finish.w / 2;
      const cy = finish.y + finish.h / 2;
      for (const chip of chips) {
        expect(cx + chip.x).toBeGreaterThanOrEqual(finish.x);
        expect(cx + chip.x + chip.w).toBeLessThanOrEqual(finish.x + finish.w);
        expect(cy + chip.y).toBeGreaterThanOrEqual(finish.y);
        expect(cy + chip.y + chip.h).toBeLessThanOrEqual(finish.y + finish.h);
      }
    }
  });

  it('fits the rally lines inside the finish card', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const card = layoutRaceHud(w, h).finish;
      // Header: 9 px stage line and NEW BEST! either side of the 11 px title.
      const header =
        formatStageLine(2, 2).length * 9 * 0.55 +
        'NEW BEST!'.length * 9 * 0.55 +
        'RALLY FINISH'.length * 11 * 0.55 +
        20;
      expect(header, `${w}x${h} header`).toBeLessThan(card.w);
      // One centred line of running total, and the foot action.
      expect(formatRallyTotal(6000).length * 10 * 0.55).toBeLessThan(card.w - 24);
      // The banner's worst case: a five-minute total and a two-digit split.
      expect(rallyBanner(view({ total: 3600, splitDelta: 12.34 })).length * 10 * 0.55).toBeLessThan(
        card.w - 24,
      );
      expect(
        formatFinishAction(view({ stage: 2, done: true })).length * 9 * 0.55,
      ).toBeLessThan(card.w - 40);
    }
  });
});

describe('the stage tab', () => {
  it('letters the running stage, and nothing off the rally', () => {
    expect(stageTabText({ stage: 2, stages: 2 })).toBe(formatStageLine(2, 2));
    expect(stageTabText({ stage: 1, stages: 3 })).toBe('STAGE 1/3');
    expect(stageTabText({ stage: 2, stages: 3 })).toBe('STAGE 2/3');
    expect(stageTabText({ stage: 3, stages: 3 })).toBe('STAGE 3/3');
    expect(stageTabText(null)).toBe('');
  });

  it('sits under the timer and pushes the split stack down, in both orientations', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h, false, true);
      expect(layout.stage.x).toBe(layout.timer.x);
      expect(layout.stage.y).toBe(layout.timer.y + layout.timer.h + 6);
      expect(layout.delta.y).toBe(layout.stage.y + layout.stage.h + 6);
      expect(layout.ghost.y).toBe(layout.delta.y + layout.delta.h + 6);
      expect(inside(layout.stage, w, h), `${w}x${h} stage tab`).toBe(true);
      expect(layout.stage.w).toBeGreaterThanOrEqual('STAGE 2/2'.length * 11 * 0.55 + 12);
      const band = { x: w * 0.3, y: h * 0.3, w: w * 0.4, h: h * 0.4 };
      for (const rect of [layout.stage, layout.delta, layout.ghost]) {
        expect(overlaps(rect, band), `${w}x${h} rally caption in the centre`).toBe(false);
        expect(overlaps(rect, layout.minimap), `${w}x${h} rally caption on the map`).toBe(false);
        expect(overlaps(rect, layout.reserved), `${w}x${h} rally caption on the tabs`).toBe(false);
      }
    }
  });

  it('leaves the single-map stack tight', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      expect(layout.stage.w).toBe(0);
      expect(layout.stage.h).toBe(0);
      expect(layout.delta.y).toBe(layout.timer.y + layout.timer.h + 6);
    }
  });
});

describe('pace notes', () => {
  const notes: PaceNote[] = [
    { s: 100, dir: 'L', grade: 'HAIRPIN' },
    { s: 500, dir: 'R', grade: 'TIGHT' },
  ];
  const LENGTH = 1000;

  it('letters the grade and the side as a narrator caption', () => {
    expect(paceNoteText({ s: 0, dir: 'L', grade: 'HAIRPIN' })).toBe('HAIRPIN LEFT!');
    expect(paceNoteText({ s: 0, dir: 'R', grade: 'HAIRPIN' })).toBe('HAIRPIN RIGHT!');
    expect(paceNoteText({ s: 0, dir: 'L', grade: 'TIGHT' })).toBe('TIGHT LEFT!');
    expect(paceNoteText({ s: 0, dir: 'R', grade: 'TIGHT' })).toBe('TIGHT RIGHT!');
    expect(paceNoteText({ s: 0, dir: 'L', grade: 'S' })).toBe('S-BEND LEFT!');
    expect(paceNoteText({ s: 0, dir: 'R', grade: 'S' })).toBe('S-BEND RIGHT!');
  });

  it('waits until the note is 1.6 s away at the current speed', () => {
    const state = createPaceCaptionState(notes.length);
    updatePaceCaption(state, notes, LENGTH, 0, 30, 1 / 60);
    expect(state.index).toBe(-1);
    // 32 m behind the entry at 20 m/s is exactly the lead time.
    updatePaceCaption(state, notes, LENGTH, 68, 20, 1 / 60);
    expect(state.index).toBe(0);
    expect(state.hold).toBeCloseTo(PACE_HOLD_SECONDS, 6);
  });

  it('holds the caption for ~1.2 s and never repeats it', () => {
    const state = createPaceCaptionState(notes.length);
    updatePaceCaption(state, notes, LENGTH, 70, 20, 0);
    expect(state.index).toBe(0);
    updatePaceCaption(state, notes, LENGTH, 70, 20, PACE_HOLD_SECONDS / 2);
    expect(state.index).toBe(0);
    updatePaceCaption(state, notes, LENGTH, 70, 20, PACE_HOLD_SECONDS / 2);
    expect(state.index).toBe(-1);
    // Still short of the entry, but that note belongs to this lap already.
    updatePaceCaption(state, notes, LENGTH, 70, 20, 1);
    expect(state.index).toBe(-1);
  });

  it('takes the nearest note ahead, wrapping round the line', () => {
    const state = createPaceCaptionState(notes.length);
    // Note 0 is behind and note 1 is 380 m out: nothing to say.
    updatePaceCaption(state, notes, LENGTH, 120, 30, 0);
    expect(state.index).toBe(-1);
    updatePaceCaption(state, notes, LENGTH, 480, 20, 0);
    expect(state.index).toBe(1);

    const wrap = createPaceCaptionState(notes.length);
    updatePaceCaption(wrap, notes, LENGTH, 980, 100, 0);
    expect(wrap.index).toBe(0);
  });

  it('says nothing when the car is stopped', () => {
    const state = createPaceCaptionState(notes.length);
    updatePaceCaption(state, notes, LENGTH, 99, 0, 1 / 60);
    expect(state.index).toBe(-1);
  });

  it('forgets every note when the run restarts', () => {
    const state = createPaceCaptionState(notes.length);
    updatePaceCaption(state, notes, LENGTH, 70, 20, 0);
    expect(state.index).toBe(0);
    resetPaceCaption(state);
    expect(state.index).toBe(-1);
    updatePaceCaption(state, notes, LENGTH, 70, 20, 0);
    expect(state.index).toBe(0);
  });

  it('shows each note exactly once over a lap', () => {
    const state = createPaceCaptionState(notes.length);
    const seen: string[] = [];
    let last = -1;
    const dt = 1 / 60;
    for (let s = 0; s <= LENGTH; s += 30 * dt) {
      updatePaceCaption(state, notes, LENGTH, s, 30, dt);
      if (state.index !== last) {
        last = state.index;
        if (last >= 0) seen.push(paceNoteText(notes[last]!));
      }
    }
    expect(seen).toEqual(['HAIRPIN LEFT!', 'TIGHT RIGHT!']);
  });
});

describe('countdownPop', () => {
  it('keeps the first digit at full size on a held grid', () => {
    expect(countdownPop(0, true)).toBe(1);
    expect(countdownPop(0.1, true)).toBe(1);
    expect(countdownPop(0, false)).toBeCloseTo(0.55, 6);
    expect(countdownPop(0.1, false)).toBeCloseTo(0.8363636, 4);
  });
});

describe('rallyMedalPop', () => {
  it('rests at full size on any card that is not a gold rally', () => {
    for (const age of [-1, 0, 0.01, 0.06, 0.2, 5]) {
      expect(rallyMedalPop(age, false)).toBe(1);
    }
  });

  it('pops in two printed steps and then rests at 1', () => {
    expect(rallyMedalPop(0, true)).toBe(RALLY_POP_HIT);
    expect(rallyMedalPop(RALLY_POP_STEP * 0.99, true)).toBe(RALLY_POP_HIT);
    expect(rallyMedalPop(RALLY_POP_STEP, true)).toBe(RALLY_POP_SETTLE);
    expect(rallyMedalPop(RALLY_POP_STEP * 1.99, true)).toBe(RALLY_POP_SETTLE);
    expect(rallyMedalPop(RALLY_POP_STEP * 2, true)).toBe(1);
    expect(rallyMedalPop(1, true)).toBe(1);
  });

  it('never pops before the card lands, and only ever shrinks towards rest', () => {
    expect(rallyMedalPop(-0.01, true)).toBe(1);
    expect(rallyMedalPop(Number.NaN, true)).toBe(1);
    let last = Infinity;
    for (let age = 0; age <= RALLY_POP_STEP * 3; age += RALLY_POP_STEP / 8) {
      const scale = rallyMedalPop(age, true);
      expect(scale).toBeLessThanOrEqual(last);
      expect(scale).toBeGreaterThanOrEqual(1);
      last = scale;
    }
    expect(last).toBe(1);
  });
});

describe('holdPulse', () => {
  it('holds the gas tab at rest scale when the grid is not waiting', () => {
    expect(holdPulse(0, false)).toBe(1);
    expect(holdPulse(12.345, false)).toBe(1);
  });

  it('breathes the gas tab 1.0 -> 1.06 at ~1.5 Hz while the grid waits', () => {
    const period = 1 / HOLD_PULSE_HZ;
    expect(holdPulse(0, true)).toBeCloseTo(1, 9);
    expect(holdPulse(period / 2, true)).toBeCloseTo(1.06, 9);
    expect(holdPulse(period, true)).toBeCloseTo(1, 9);
    expect(holdPulse(period * 1.5, true)).toBeCloseTo(1.06, 9);
    // Never shrinks below the tab's rest size: a shrinking tab reads as a press, not a wait.
    for (let t = 0; t < 4; t += 0.05) {
      const s = holdPulse(t, true);
      expect(s).toBeGreaterThanOrEqual(1);
      expect(s).toBeLessThanOrEqual(1.06 + 1e-9);
    }
  });

  it('keeps the pulsed gas tab on screen and clear of the car', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
      [1280, 720],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      const band = { x: w * 0.3, y: h * 0.3, w: w * 0.4, h: h * 0.4 };
      const peak = holdPulse(1 / HOLD_PULSE_HZ / 2, true);
      for (const r of [layout.hintGas, layout.hintKeys]) {
        const pulsed = {
          x: r.x + (r.w - r.w * peak) / 2,
          y: r.y + (r.h - r.h * peak) / 2,
          w: r.w * peak,
          h: r.h * peak,
        };
        expect(overlaps(pulsed, band), `${w}x${h} pulsed hint in the centre`).toBe(false);
        expect(inside(pulsed, w, h)).toBe(true);
      }
    }
  });
});

describe('layoutRaceHud', () => {
  const views: [number, number][] = [
    [844, 390],
    [390, 844],
  ];

  for (const [w, h] of views) {
    describe(`${w}x${h}`, () => {
      const layout = layoutRaceHud(w, h);

      it('keeps every caption on screen', () => {
        for (const rect of [
          layout.minimap,
          layout.timer,
          layout.delta,
          layout.ghost,
          layout.driftPending,
          layout.driftTotal,
          layout.hintSteer,
          layout.hintGas,
          layout.hintKeys,
          layout.finish,
          layout.pace,
        ]) {
          expect(inside(rect, w, h)).toBe(true);
        }
      });

      it('stacks the ghost gap third, under the split', () => {
        expect(layout.ghost.x).toBe(layout.delta.x);
        expect(layout.ghost.y).toBe(layout.delta.y + layout.delta.h + 6);
        expect(overlaps(layout.ghost, layout.timer)).toBe(false);
        expect(overlaps(layout.ghost, layout.delta)).toBe(false);
        // Clear of the countdown stamp, which lands in the upper-left band in landscape.
        expect(overlaps(layout.ghost, layout.countdown)).toBe(false);
        // The widest realistic copy still fits its caption box at 12 px.
        expect(layout.ghost.w).toBeGreaterThanOrEqual('GHOST +10.00'.length * 12 * 0.55 + 12);
      });

      it('puts the timer top-left with the split stacked under it', () => {
        // B7 freed this corner: the stats pill only shows alongside Debug.
        expect(layout.timer.x).toBe(10);
        expect(layout.timer.y).toBe(8);
        expect(layout.timer.h).toBe(46);
        expect(layout.delta.x).toBe(layout.timer.x);
        expect(layout.delta.w).toBe(layout.timer.w);
        expect(layout.delta.y).toBe(layout.timer.y + layout.timer.h + 6);
        expect(overlaps(layout.delta, layout.timer)).toBe(false);
        expect(overlaps(layout.timer, layout.minimap)).toBe(false);
        expect(overlaps(layout.timer, layout.reserved)).toBe(false);
        expect(centreX(layout.timer)).toBeLessThan(w / 2);
        expect(centreX(layout.delta)).toBeLessThan(w / 2);
      });

      it('keeps the timer, split, ghost gap and drift captions off the map and debug tabs', () => {
        const captions = [layout.timer, layout.delta, layout.ghost, layout.driftPending, layout.driftTotal];
        for (const rect of captions) {
          expect(overlaps(rect, layout.minimap)).toBe(false);
          expect(overlaps(rect, layout.reserved)).toBe(false);
        }
      });

      it('stacks the drift captions and clears the steer/gas hints', () => {
        expect(overlaps(layout.driftPending, layout.driftTotal)).toBe(false);
        for (const hint of [layout.hintSteer, layout.hintGas]) {
          expect(overlaps(hint, layout.driftPending)).toBe(false);
          expect(overlaps(hint, layout.driftTotal)).toBe(false);
          expect(overlaps(hint, layout.timer)).toBe(false);
          expect(overlaps(hint, layout.delta)).toBe(false);
        }
        expect(overlaps(layout.hintSteer, layout.hintGas)).toBe(false);
      });

      it('sits the pace caption top-centre, clear of every tab and the car', () => {
        expect(Math.abs(centreX(layout.pace) - w / 2)).toBeLessThanOrEqual(1);
        expect(layout.pace.y).toBeGreaterThanOrEqual(layout.minimap.y + layout.minimap.h);
        for (const rect of [
          layout.minimap,
          layout.reserved,
          layout.timer,
          layout.delta,
          layout.ghost,
          layout.driftPending,
          layout.driftTotal,
          layout.hintSteer,
          layout.hintGas,
          layout.hintKeys,
          layout.countdown,
        ]) {
          expect(overlaps(layout.pace, rect), `${w}x${h} pace covers a tab`).toBe(false);
        }
        // Widest copy ("HAIRPIN RIGHT!") at 14 px condensed caps, plus padding.
        expect(layout.pace.w).toBeGreaterThanOrEqual('HAIRPIN RIGHT!'.length * 14 * 0.55 + 16);
      });

      it('puts the steer hint on the opposite half to the gas hint', () => {
        expect(centreX(layout.hintSteer)).toBeLessThan(w / 2);
        expect(centreX(layout.hintGas)).toBeGreaterThan(w / 2);
      });

      it('centres the finish card without touching the top furniture', () => {
        expect(Math.abs(centreX(layout.finish) - w / 2)).toBeLessThanOrEqual(1);
        expect(overlaps(layout.finish, layout.minimap)).toBe(false);
        expect(overlaps(layout.finish, layout.reserved)).toBe(false);
      });

      it('leaves the bottom-centre title caption clear in portrait', () => {
        if (layout.portrait) {
          expect(h - (layout.driftTotal.y + layout.driftTotal.h)).toBeGreaterThanOrEqual(34);
        }
      });
    });
  }

  it('reports the orientation', () => {
    expect(layoutRaceHud(844, 390).portrait).toBe(false);
    expect(layoutRaceHud(390, 844).portrait).toBe(true);
  });

  it('keeps every racing caption out of the central 40% x 40% of the frame', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
      [1280, 720],
      [360, 640],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      // Written out here rather than via a shared helper, so a layout bug cannot pass by
      // moving the definition of "central" with it.
      const band = { x: w * 0.3, y: h * 0.3, w: w * 0.4, h: h * 0.4 };
      for (const rect of racingRects(layout)) {
        expect(
          overlaps(rect, band),
          `${w}x${h} caption in the centre: ${JSON.stringify(rect)}`,
        ).toBe(false);
      }
    }
  });

  it('keeps the countdown numeral off the car', () => {
    // The reviewer's acceptance box: 120x80 CSS px at the screen centre. The real car
    // sits just below centre, so clearing this box clears the hero in both orientations.
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      const car = { x: w / 2 - 60, y: h / 2 - 40, w: 120, h: 80 };
      expect(overlaps(layout.countdown, car), `${w}x${h} countdown over the car`).toBe(false);
      expect(inside(layout.countdown, w, h)).toBe(true);
    }
  });

  it('shares no space with the minimap or the debug tabs', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      expect(overlaps(layout.countdown, layout.minimap)).toBe(false);
      expect(overlaps(layout.countdown, layout.reserved)).toBe(false);
    }
  });

  it('prints the countdown at about 70% of its old size', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const short = Math.min(w, h);
      const before = Math.min(170, Math.max(80, short * 0.3));
      const layout = layoutRaceHud(w, h);
      expect(layout.countdownSize / before).toBeGreaterThan(0.68);
      expect(layout.countdownSize / before).toBeLessThan(0.72);
    }
  });

  it('puts the countdown in the upper third in landscape', () => {
    const layout = layoutRaceHud(844, 390);
    expect(layout.countdown.y + layout.countdown.h).toBeLessThan(390 / 3);
  });

  it('tucks the pace caption under the minimap in landscape and the timer stack in portrait', () => {
    const land = layoutRaceHud(844, 390);
    expect(land.portrait).toBe(false);
    expect(land.pace.y).toBeGreaterThanOrEqual(land.minimap.y + land.minimap.h);
    expect(land.pace.y).toBeLessThan(land.minimap.y + land.minimap.h + 8);
    const port = layoutRaceHud(390, 844);
    expect(port.portrait).toBe(true);
    expect(port.pace.y).toBeGreaterThanOrEqual(port.ghost.y + port.ghost.h);
    expect(port.pace.y).toBeGreaterThanOrEqual(port.minimap.y + port.minimap.h);
  });

  it('puts the countdown above the car with a margin in portrait', () => {
    const layout = layoutRaceHud(390, 844);
    // The portrait car sits below centre after the framing lift, so "the car" starts at
    // the centre box's top edge; the numeral must end clear above it.
    expect(layout.countdown.y + layout.countdown.h).toBeLessThan(844 / 2 - 40);
  });

  it('mirrors the hint boxes for a left-handed player', () => {
    const right = layoutRaceHud(844, 390, false);
    const left = layoutRaceHud(844, 390, true);
    expect(centreX(left.hintSteer)).toBeGreaterThan(844 / 2);
    expect(centreX(left.hintGas)).toBeLessThan(844 / 2);
    expect(left.hintSteer.x).toBe(right.hintGas.x);
    expect(left.hintGas.x).toBe(right.hintSteer.x);
  });

  it('puts one keyboard caption in the steer/gas band, clear of the car and countdown', () => {
    for (const [w, h] of [
      [844, 390],
      [1280, 720],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      // The reviewer's acceptance box: the hero car at screen centre, and the numeral.
      const car = { x: w / 2 - 60, y: h / 2 - 40, w: 120, h: 80 };
      expect(overlaps(layout.hintKeys, car), `${w}x${h} keyboard hint over the car`).toBe(false);
      expect(overlaps(layout.hintKeys, layout.countdown), `${w}x${h} hint over the countdown`).toBe(
        false,
      );
      // One box in the gas/steer band, centred, and no wider than the two touch tabs.
      expect(layout.hintKeys.y).toBe(layout.hintSteer.y);
      expect(layout.hintKeys.h).toBe(layout.hintSteer.h);
      expect(Math.abs(centreX(layout.hintKeys) - w / 2)).toBeLessThanOrEqual(1);
      const bandLeft = Math.min(layout.hintSteer.x, layout.hintGas.x);
      const bandRight = Math.max(
        layout.hintSteer.x + layout.hintSteer.w,
        layout.hintGas.x + layout.hintGas.w,
      );
      expect(layout.hintKeys.x).toBeGreaterThanOrEqual(bandLeft);
      expect(layout.hintKeys.x + layout.hintKeys.w).toBeLessThanOrEqual(bandRight);
    }
  });

  it('leaves room for the keyboard copy in its caption box', () => {
    expect(KEY_HINT).toBe('← → STEER · ↑/SPACE GAS · SHIFT DRIFT · R RESTART');
    for (const [w, h] of [
      [844, 390],
      [1280, 720],
      [390, 844],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      // ~0.5 em average for condensed caps at 12 px, plus ~14 px of padding.
      expect(layout.hintKeys.w).toBeGreaterThanOrEqual(KEY_HINT.length * 12 * 0.5 + 14);
    }
  });

  it('reads the is-touch class off the document root', () => {
    const cls = (...names: string[]) => ({ contains: (name: string) => names.includes(name) });
    expect(resolveHintDevice(cls('is-touch'), cls())).toBe('touch');
    expect(resolveHintDevice(cls(), cls('is-touch'))).toBe('touch');
    expect(resolveHintDevice(cls(), cls())).toBe('keyboard');
    expect(resolveHintDevice(null, null)).toBe('keyboard');
    expect(resolveHintDevice(undefined, undefined)).toBe('keyboard');
  });

  it('fits the run and best drift badges inside the finish card', () => {
    for (const [w, h] of [
      [844, 390],
      [390, 844],
    ] as [number, number][]) {
      const layout = layoutRaceHud(w, h);
      const card = layout.finish;
      const cx = card.x + card.w / 2;
      const cy = card.y + card.h / 2;
      const onCard = (r: Rect) =>
        inside({ x: cx + r.x, y: cy + r.y, w: r.w, h: r.h }, card.x + card.w, card.y + card.h) &&
        cx + r.x >= card.x &&
        cy + r.y >= card.y;
      expect(onCard(layout.cardDrift)).toBe(true);
      expect(onCard(layout.cardBest)).toBe(true);
      // Side by side, never overlapping, with room for "BEST DRIFT 1,240".
      expect(layout.cardDrift.x + layout.cardDrift.w).toBeLessThanOrEqual(layout.cardBest.x);
      expect(layout.cardDrift.y).toBe(layout.cardBest.y);
      for (const r of [layout.cardDrift, layout.cardBest]) {
        expect(r.w).toBeGreaterThanOrEqual('BEST DRIFT 1,240'.length * 10 * 0.55);
        // Clear of the "TAP TO RETRY" rule at the card's foot.
        expect(r.y + r.h).toBeLessThanOrEqual(card.h / 2 - 30);
      }
    }
  });

  it('reserves the same minimap band as the CSS inset', () => {
    expect(layoutRaceHud(844, 390).minimap).toEqual({ x: 376, y: 8, w: 92, h: 79 });
    expect(layoutRaceHud(390, 844).minimap).toEqual({ x: 149, y: 8, w: 92, h: 79 });
  });
});
