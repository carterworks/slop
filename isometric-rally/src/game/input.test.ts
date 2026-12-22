import { describe, expect, it } from 'vitest';
import {
  createInputCore,
  steerRangeFor,
  KEYBOARD_GRIP_STEER,
  STEER_DEAD_ZONE_PX,
  type InputCore,
} from './input';

const W = 1000;
const H = 600;
const RANGE = steerRangeFor(W, H);
const DEAD = STEER_DEAD_ZONE_PX;
const TRAVEL = RANGE - DEAD;

/** Steer the core's mapping should produce for a drag of dx px. */
const steerAt = (dx: number): number =>
  Math.sign(dx) * Math.min(1, Math.max(0, (Math.abs(dx) - DEAD) / TRAVEL));

function steerDown(input: InputCore, id = 2, x = 400, y = 300): void {
  input.pointerDown(id, x, y, W, H);
}

describe('touch sides', () => {
  it('uses the right half for gas and the left half for steering', () => {
    const input = createInputCore();
    expect(input.pointerDown(1, 800, 300, W, H)).toBe(true);
    expect(input.state.throttle).toBe(1);
    expect(input.state.gasPos).toEqual({ x: 800, y: 300 });
    expect(input.state.steerAnchor).toBeNull();

    expect(input.pointerDown(2, 200, 300, W, H)).toBe(true);
    expect(input.state.steerAnchor).toEqual({ x: 200, y: 300 });
    expect(input.state.steerPos).toEqual({ x: 200, y: 300 });
    expect(input.state.steer).toBe(0);
    expect(input.state.touchActive).toBe(true);
  });

  it('swaps the halves when left-handed', () => {
    const input = createInputCore({ leftHanded: true });
    input.pointerDown(1, 200, 300, W, H);
    expect(input.state.gasPos).toEqual({ x: 200, y: 300 });
    expect(input.state.steerAnchor).toBeNull();

    input.pointerDown(2, 800, 300, W, H);
    expect(input.state.steerAnchor).toEqual({ x: 800, y: 300 });
    expect(input.state.gasPos).toEqual({ x: 200, y: 300 });
  });

  it('can swap sides at runtime', () => {
    const input = createInputCore();
    input.setLeftHanded(true);
    input.pointerDown(1, 200, 300, W, H);
    expect(input.state.gasPos).toEqual({ x: 200, y: 300 });
    expect(input.state.steerAnchor).toBeNull();
  });

  it('ignores pointers that start on HUD controls', () => {
    const input = createInputCore();
    expect(input.pointerDown(1, 800, 300, W, H, true)).toBe(false);
    expect(input.pointerDown(2, 200, 300, W, H, true)).toBe(false);
    expect(input.state.throttle).toBe(0);
    expect(input.state.steerAnchor).toBeNull();
    expect(input.state.touchActive).toBe(false);
  });
});

describe('floating steer stick', () => {
  it('ignores movement inside the dead zone', () => {
    const input = createInputCore();
    steerDown(input);

    input.pointerMove(2, 400 + 7, 300);
    expect(input.state.steer).toBe(0);
    input.pointerMove(2, 400 - 8, 300);
    expect(input.state.steer).toBe(0);
    input.pointerMove(2, 400 + RANGE, 300);
    expect(input.state.steer).toBe(1);
    input.pointerMove(2, 400 + DEAD + 0.1, 300);
    expect(input.state.steer).toBeGreaterThan(0);
    expect(input.state.steer).toBeLessThan(0.01);
  });

  it('clamps at full lock and drags the anchor along', () => {
    const input = createInputCore();
    steerDown(input);

    input.pointerMove(2, 400 + RANGE * 3, 300);
    expect(input.state.steer).toBe(1);
    expect(input.state.steerAnchor!.x).toBeCloseTo(400 + RANGE * 2, 6);

    input.pointerMove(2, 400 + RANGE * 2.9, 300);
    expect(input.state.steer).toBeCloseTo(steerAt(RANGE * 0.9), 6);
    expect(input.state.steerAnchor!.x).toBeCloseTo(400 + RANGE * 2, 6);
  });

  it('drags the anchor vertically too, without changing steer', () => {
    const input = createInputCore();
    steerDown(input);

    input.pointerMove(2, 400, 300 + RANGE * 4);
    expect(input.state.steer).toBe(0);
    expect(input.state.steerAnchor!.x).toBe(400);
    expect(input.state.steerAnchor!.y).toBeCloseTo(300 + RANGE * 3, 6);
  });

  it('returns steer to centre on release', () => {
    const input = createInputCore();
    steerDown(input);
    input.pointerMove(2, 400 + RANGE * 0.8, 300);
    expect(input.state.steer).toBeCloseTo(steerAt(RANGE * 0.8), 6);

    input.pointerUp(2);
    expect(input.state.steer).toBe(0);
    expect(input.state.steerAnchor).toBeNull();
    expect(input.state.steerPos).toBeNull();
    expect(input.state.touchActive).toBe(false);
  });
});

describe('touch calibration', () => {
  const SCREENS = [
    { name: 'portrait', w: 390, h: 844 },
    { name: 'landscape', w: 844, h: 390 },
  ];

  for (const { name, w, h } of SCREENS) {
    it(`locks at 72 px and ignores 8 px of jitter on a ${name} phone`, () => {
      const x = Math.round(w * 0.25);
      const y = Math.round(h * 0.5);
      const input = createInputCore();
      input.pointerDown(2, x, y, w, h);

      input.pointerMove(2, x + DEAD - 1, y);
      expect(input.state.steer).toBe(0);
      input.pointerMove(2, x - DEAD, y);
      expect(input.state.steer).toBe(0);
      input.pointerMove(2, x + DEAD + 0.01, y);
      expect(input.state.steer).toBeGreaterThan(0);

      input.pointerMove(2, x + 40, y);
      expect(input.state.steer).toBeCloseTo((40 - DEAD) / (72 - DEAD), 6);
      input.pointerMove(2, x + 71, y);
      expect(input.state.steer).toBeLessThan(1);
      input.pointerMove(2, x + 72, y);
      expect(input.state.steer).toBe(1);

      input.pointerMove(2, x - 72, y);
      expect(input.state.steer).toBe(-1);
    });
  }

  it('keeps full lock reachable on small screens and 20% of the short side', () => {
    expect(steerRangeFor(320, 568)).toBe(64);
    expect(steerRangeFor(390, 844)).toBe(72);
    expect(steerRangeFor(844, 390)).toBe(72);
    expect(steerRangeFor(200, 160)).toBe(48);
  });

  it('moves the full-lock drag with sensitivity, never the reachable lock', () => {
    const soft = createInputCore({ sensitivity: 0.6 });
    soft.pointerDown(2, 100, 300, W, H);
    soft.pointerMove(2, 140, 300);
    expect(soft.state.steer).toBeCloseTo((40 - DEAD) / (TRAVEL / 0.6), 6);
    soft.pointerMove(2, 100 + DEAD + TRAVEL / 0.6, 300);
    expect(soft.state.steer).toBe(1);

    const sharp = createInputCore({ sensitivity: 1.6 });
    sharp.pointerDown(2, 100, 300, W, H);
    sharp.pointerMove(2, 140, 300);
    expect(sharp.state.steer).toBeCloseTo((40 - DEAD) / (TRAVEL / 1.6), 6);
    sharp.pointerMove(2, 100 + DEAD + TRAVEL / 1.6, 300);
    expect(sharp.state.steer).toBe(1);
  });

  it('clamps sensitivity to 0.6–1.6, and falls back to 1 when unset or NaN', () => {
    const cases: [number, number][] = [
      [0.1, 0.6],
      [5, 1.6],
      [Number.NaN, 1],
    ];
    for (const [given, effective] of cases) {
      const input = createInputCore({ sensitivity: given });
      input.pointerDown(2, 100, 300, W, H);
      input.pointerMove(2, 100 + DEAD + TRAVEL / effective, 300);
      expect(input.state.steer, String(given)).toBeCloseTo(1, 6);
    }
  });
});

describe('pointer ownership', () => {
  it('keeps the first steer pointer and hands over when it lifts', () => {
    const input = createInputCore();
    steerDown(input, 2, 400, 300);

    expect(input.pointerDown(3, 100, 100, W, H)).toBe(false);
    input.pointerMove(3, 0, 300);
    expect(input.state.steerAnchor).toEqual({ x: 400, y: 300 });
    expect(input.state.steer).toBe(0);

    input.pointerUp(3);
    expect(input.state.steerAnchor).toEqual({ x: 400, y: 300 });

    input.pointerUp(2);
    expect(input.state.steerAnchor).toBeNull();

    expect(input.pointerDown(4, 300, 200, W, H)).toBe(true);
    expect(input.state.steerAnchor).toEqual({ x: 300, y: 200 });
  });

  it('keeps the first gas pointer and hands over when it lifts', () => {
    const input = createInputCore();
    expect(input.pointerDown(1, 800, 300, W, H)).toBe(true);
    expect(input.pointerDown(2, 900, 400, W, H)).toBe(false);

    input.pointerUp(2);
    expect(input.state.throttle).toBe(1);
    expect(input.state.gasPos).toEqual({ x: 800, y: 300 });

    input.pointerUp(1);
    expect(input.state.throttle).toBe(0);
    expect(input.state.gasPos).toBeNull();

    expect(input.pointerDown(3, 850, 350, W, H)).toBe(true);
    expect(input.state.throttle).toBe(1);
  });

  it('tracks the gas finger as it moves', () => {
    const input = createInputCore();
    input.pointerDown(1, 800, 300, W, H);
    input.pointerMove(1, 820, 340);
    expect(input.state.gasPos).toEqual({ x: 820, y: 340 });
    expect(input.state.throttle).toBe(1);
  });

  it('clears everything on cancel', () => {
    const input = createInputCore();
    input.pointerDown(1, 800, 300, W, H);
    steerDown(input);
    input.pointerMove(2, 400 + RANGE * 0.7, 300);

    input.pointerUp(2);
    input.pointerUp(1);
    expect(input.state.throttle).toBe(0);
    expect(input.state.steer).toBe(0);
    expect(input.state.touchActive).toBe(false);
    expect(input.state.gasPos).toBeNull();
    expect(input.state.steerPos).toBeNull();

    input.pointerUp(99);
    expect(input.state.touchActive).toBe(false);
  });
});

describe('keyboard', () => {
  it('gives instant gas and brake', () => {
    const input = createInputCore();
    input.keyDown('ArrowUp');
    expect(input.state.throttle).toBe(1);
    input.keyUp('ArrowUp');
    input.keyDown('KeyW');
    expect(input.state.throttle).toBe(1);
    input.keyUp('KeyW');
    input.keyDown('Space');
    expect(input.state.throttle).toBe(1);
    input.keyUp('Space');
    expect(input.state.throttle).toBe(0);

    input.keyDown('ArrowDown');
    expect(input.state.brake).toBe(1);
    input.keyUp('ArrowDown');
    expect(input.state.brake).toBe(0);
    input.keyDown('KeyS');
    expect(input.state.brake).toBe(1);
  });

  it('ramps a held arrow to the 0.85 grip cap in 0.2 s and back in 0.08 s', () => {
    const input = createInputCore();
    input.keyDown('ArrowRight');
    input.update(0.1);
    expect(input.state.steer).toBeCloseTo(0.425, 6);
    input.update(0.1);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);
    input.update(0.5);
    expect(input.state.steer).toBe(KEYBOARD_GRIP_STEER);

    input.keyUp('ArrowRight');
    input.update(0.04);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER - 0.5, 6);
    input.update(0.04);
    expect(input.state.steer).toBeCloseTo(0, 6);
    input.update(0.1);
    expect(input.state.steer).toBe(0);
  });

  it('never reaches the 0.9 lock or throws the 0.6/0.12 s flick on its own', () => {
    expect(KEYBOARD_GRIP_STEER).toBeLessThan(0.9);
    const input = createInputCore();
    input.keyDown('ArrowRight');
    const frame = 1 / 120;
    const samples: number[] = [];
    for (let t = 0; t < 1; t += frame) {
      input.update(frame);
      samples.push(input.state.steer);
    }
    let peak = 0;
    let window = 0;
    for (let i = 0; i < samples.length; i++) {
      peak = Math.max(peak, samples[i]);
      const back = i - Math.round(0.12 / frame);
      if (back >= 0) window = Math.max(window, samples[i] - samples[back]);
    }
    expect(peak).toBeLessThanOrEqual(KEYBOARD_GRIP_STEER);
    expect(window).toBeLessThanOrEqual(0.6);
  });

  it('sends full lock within one frame while shift is held', () => {
    const input = createInputCore();
    input.keyDown('ShiftLeft');
    input.keyDown('ArrowRight');
    input.update(1 / 120);
    expect(input.state.steer).toBe(1);

    input.keyUp('ShiftLeft');
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);

    input.keyDown('ShiftRight');
    input.update(1 / 120);
    expect(input.state.steer).toBe(1);
  });

  it('does nothing for shift on its own', () => {
    const input = createInputCore();
    input.keyDown('ShiftLeft');
    input.update(0.2);
    expect(input.state.steer).toBe(0);
  });

  it('steers left with the left keys', () => {
    const input = createInputCore();
    input.keyDown('ArrowLeft');
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(-KEYBOARD_GRIP_STEER, 6);
    input.keyUp('ArrowLeft');
    input.keyDown('KeyA');
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(-KEYBOARD_GRIP_STEER, 6);
  });

  it('cancels opposite directions to zero', () => {
    const input = createInputCore();
    input.keyDown('ArrowRight');
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);

    input.keyDown('ArrowLeft');
    input.update(0.08);
    expect(input.state.steer).toBeCloseTo(0, 6);

    input.keyUp('ArrowLeft');
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);
  });

  it('ignores key repeat', () => {
    const input = createInputCore();
    input.keyDown('ArrowRight');
    input.update(0.1);
    input.keyDown('ArrowRight', true);
    input.update(0.1);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);

    input.keyDown('KeyR');
    expect(input.state.restart).toBe(true);
    expect(input.state.restart).toBe(false);
    input.keyDown('KeyR', true);
    expect(input.state.restart).toBe(false);
  });

  it('ignores unknown keys', () => {
    const input = createInputCore();
    input.keyDown('KeyQ');
    input.update(0.2);
    expect(input.state.throttle).toBe(0);
    expect(input.state.steer).toBe(0);
    expect(input.state.brake).toBe(0);
  });
});

describe('combining touch and keyboard', () => {
  it('takes the larger throttle', () => {
    const input = createInputCore();
    input.keyDown('KeyW');
    expect(input.pointerDown(1, 800, 300, W, H)).toBe(true);
    expect(input.state.throttle).toBe(1);
    input.keyUp('KeyW');
    expect(input.state.throttle).toBe(1);
    input.pointerUp(1);
    expect(input.state.throttle).toBe(0);
  });

  it('lets a steer finger own steering and hands back to the keyboard', () => {
    const input = createInputCore();
    input.keyDown('ArrowRight');
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);

    steerDown(input);
    input.pointerMove(2, 400 - RANGE * 0.5, 300);
    expect(input.state.steer).toBeCloseTo(steerAt(-RANGE * 0.5), 6);
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(steerAt(-RANGE * 0.5), 6);

    input.pointerUp(2);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);
  });

  it('falls back to the keyboard when the steer finger had zero deflection', () => {
    const input = createInputCore();
    input.keyDown('KeyD');
    steerDown(input);
    expect(input.state.steer).toBe(0);
    input.pointerUp(2);
    input.update(0.2);
    expect(input.state.steer).toBeCloseTo(KEYBOARD_GRIP_STEER, 6);
  });
});

describe('clear and restart', () => {
  it('clears pointers and keys', () => {
    const input = createInputCore();
    input.pointerDown(1, 800, 300, W, H);
    steerDown(input);
    input.pointerMove(2, 400 + RANGE * 0.7, 300);
    input.keyDown('ArrowRight');
    input.keyDown('KeyS');
    input.update(0.06);

    input.clear();
    expect(input.state.throttle).toBe(0);
    expect(input.state.steer).toBe(0);
    expect(input.state.brake).toBe(0);
    expect(input.state.touchActive).toBe(false);
    expect(input.state.steerAnchor).toBeNull();
    expect(input.state.steerPos).toBeNull();
    expect(input.state.gasPos).toBeNull();

    input.update(0.5);
    expect(input.state.steer).toBe(0);

    input.pointerDown(3, 200, 300, W, H);
    expect(input.pointerDown(4, 800, 300, W, H)).toBe(true);
  });

  it('consumes the restart request once', () => {
    const input = createInputCore();
    input.keyDown('KeyR');
    expect(input.state.restart).toBe(true);
    expect(input.state.restart).toBe(false);

    input.keyUp('KeyR');
    input.keyDown('KeyR');
    expect(input.state.restart).toBe(true);
  });

  it('drops a pending restart on clear', () => {
    const input = createInputCore();
    input.keyDown('KeyR');
    input.clear();
    expect(input.state.restart).toBe(false);
  });
});

describe('allocation', () => {
  it('reuses the state and indicator objects', () => {
    const input = createInputCore();
    const state = input.state;

    steerDown(input);
    const anchor = input.state.steerAnchor!;
    const pos = input.state.steerPos!;
    input.pointerMove(2, 600, 320);
    input.update(0.016);
    expect(input.state).toBe(state);
    expect(input.state.steerAnchor).toBe(anchor);
    expect(input.state.steerPos).toBe(pos);

    input.pointerUp(2);
    steerDown(input, 3, 400, 200);
    expect(input.state.steerAnchor).toBe(anchor);
    expect(input.state.steerPos).toBe(pos);

    input.pointerDown(1, 800, 300, W, H);
    const gas = input.state.gasPos!;
    input.pointerMove(1, 810, 310);
    input.pointerUp(1);
    input.pointerDown(5, 850, 350, W, H);
    expect(input.state.gasPos).toBe(gas);
  });
});
