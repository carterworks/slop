import { describe, expect, it, vi } from 'vitest';
import { createPose } from '../car/pose';
import type { HitResult } from '../car/collide';
import type { CameraRig } from './cameraRig';
import type { JuiceFrame } from './juice';
import { createJuice, hitAnchor, hitWord, impactHitStop, solidShake } from './juice';
import { HANDLING } from '../car/physics';
import type { Overlay } from './overlay';
import { createVerticalEvents } from '../car/vertical';
import type { PlayerEvents } from './player';

const W = 844;
const H = 390;
const CLEAR = Math.min(W, H) * 0.17;

function hit(kind: HitResult['kind'], strength: number, x = 0, z = 0): HitResult {
  return { kind, strength, x, z };
}

function events(partial: Partial<PlayerEvents> = {}): PlayerEvents {
  return { ...createVerticalEvents(), hit: null, ...partial };
}

function fakeOverlay() {
  return {
    resize: vi.fn(),
    update: vi.fn(),
    redraw: vi.fn(),
    fire: vi.fn(),
    puff: vi.fn(),
    force: vi.fn(),
    setLayer: vi.fn(),
  } satisfies Overlay;
}

function fakeRig() {
  return {
    update: vi.fn(),
    punch: vi.fn(),
    shake: vi.fn(),
    hitStop: vi.fn(),
    snap: vi.fn(),
  } satisfies CameraRig;
}

function fakeAudio() {
  return { thump: vi.fn() };
}

function fakeEffects() {
  return { burst: vi.fn() };
}

function frame(partial: Partial<JuiceFrame> = {}): JuiceFrame {
  const pose = createPose();
  return {
    dt: 1 / 60,
    pose,
    events: events(),
    drifting: false,
    boost: 0,
    boostTarget: 0,
    speedFrac: 0.8,
    carX: 0,
    carY: 0,
    hitX: 0,
    hitY: 0,
    cssW: W,
    cssH: H,
    ...partial,
  };
}

/** CSS-pixel distance between two NDC points on a W×H frame. */
function ndcDistance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot((ax - bx) * W * 0.5, (ay - by) * H * 0.5);
}

describe('solidShake', () => {
  it('scales with the impact and caps at two cels', () => {
    expect(solidShake(0)).toBe(0);
    expect(solidShake(-5)).toBe(0);
    expect(solidShake(8)).toBe(1);
    expect(solidShake(16)).toBe(2);
    expect(solidShake(100)).toBe(2);
  });
});

describe('impactHitStop', () => {
  it('punctuates a real solid hit and every smash, never a graze', () => {
    expect(impactHitStop(hit('solid', 20))).toBe(30);
    expect(impactHitStop(hit('solid', 8))).toBe(0);
    expect(impactHitStop(hit('solid', 3))).toBe(0);
    expect(impactHitStop(hit('smash', 0))).toBe(20);
  });
});

describe('hitWord', () => {
  it('names the prop kind', () => {
    expect(hitWord('solid')).toBe('THWACK!');
    expect(hitWord('smash')).toBe('KRAK!');
  });
});

describe('hitAnchor', () => {
  const out = { x: 0, y: 0 };

  it('leaves a prop that already projects away from the car alone', () => {
    hitAnchor(0, 0, 0.8, 0.5, W, H, out);
    expect(out).toEqual({ x: 0.8, y: 0.5 });
  });

  it('pushes a prop under the car out to the clearance radius', () => {
    hitAnchor(0, 0, 0.01, -0.01, W, H, out);
    expect(ndcDistance(0, 0, out.x, out.y)).toBeGreaterThanOrEqual(CLEAR - 1e-6);
  });

  it('goes straight up when the prop projects exactly on the car', () => {
    hitAnchor(0, 0, 0, 0, W, H, out);
    expect(out.x).toBeCloseTo(0, 9);
    expect(out.y).toBeGreaterThan(0);
    expect(ndcDistance(0, 0, out.x, out.y)).toBeCloseTo(CLEAR, 6);
  });

  it('keeps the prop side, so a trunk on the left letterboxes on the left', () => {
    hitAnchor(0, 0, -0.02, 0, W, H, out);
    expect(out.x).toBeLessThan(0);
    expect(out.y).toBeCloseTo(0, 9);
    expect(ndcDistance(0, 0, out.x, out.y)).toBeCloseTo(CLEAR, 6);
  });

  it('uses the same CSS-pixel clearance in both orientations', () => {
    const portrait = { x: 0, y: 0 };
    hitAnchor(0.3, -0.2, 0.3, -0.2, H, W, portrait);
    const dist = Math.hypot((portrait.x - 0.3) * H * 0.5, (portrait.y + 0.2) * W * 0.5);
    expect(dist).toBeGreaterThanOrEqual(CLEAR - 1e-6);
  });
});

describe('createJuice wiring', () => {
  it('shakes, hit-stops and letters a hard solid hit at the prop', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);
    const ev = events({ hit: hit('solid', 16, 3, 4) });

    juice.update(frame({ events: ev, carX: 0, carY: 0, hitX: 0.6, hitY: 0.3 }));

    expect(rig.shake).toHaveBeenCalledWith(2, 0.08);
    expect(rig.hitStop).toHaveBeenCalledWith(30);
    expect(overlay.puff).toHaveBeenCalledTimes(1);
    const [, , x, y] = overlay.puff.mock.calls[0]!;
    expect(overlay.puff.mock.calls[0]![0]).toBe('THWACK!');
    expect(ndcDistance(0, 0, x, y)).toBeGreaterThanOrEqual(CLEAR - 1e-6);
  });

  it('never draws the hit word over the car, even head-on', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);

    juice.update(
      frame({ events: events({ hit: hit('solid', 0) }), hitX: 0, hitY: 0 }),
    );

    const [, , x, y] = overlay.puff.mock.calls[0]!;
    expect(ndcDistance(0, 0, x, y)).toBeGreaterThanOrEqual(CLEAR - 1e-6);
    expect(y).toBeGreaterThan(0);
  });

  it('gives a smash a short stop and KRAK!, and no solid shake', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);

    juice.update(
      frame({ events: events({ hit: hit('smash', 2) }), hitX: 0.4, hitY: 0.2 }),
    );

    expect(rig.hitStop).toHaveBeenCalledWith(20);
    expect(rig.shake).not.toHaveBeenCalled();
    expect(overlay.puff).toHaveBeenCalledWith(
      'KRAK!',
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('throws debris at a smashed prop, never at a solid one', () => {
    const effects = fakeEffects();
    const juice = createJuice(fakeRig(), fakeOverlay(), undefined, () => effects);

    juice.update(frame({ events: events({ hit: hit('solid', 16, 3, 4) }) }));
    expect(effects.burst).not.toHaveBeenCalled();

    juice.reset();
    juice.update(frame({ events: events({ hit: hit('smash', 12, 3, 4) }) }));
    expect(effects.burst).toHaveBeenCalledTimes(1);
    const [x, z, puffs, strength] = effects.burst.mock.calls[0]!;
    expect(x).toBe(3);
    expect(z).toBe(4);
    expect(puffs).toBeGreaterThanOrEqual(4);
    expect(puffs).toBeLessThanOrEqual(6);
    expect(strength).toBe(12);
  });

  it('bursts a smash whose caption is still in cooldown', () => {
    const overlay = fakeOverlay();
    const effects = fakeEffects();
    const juice = createJuice(fakeRig(), overlay, undefined, () => effects);

    juice.update(frame({ events: events({ hit: hit('solid', 9, 1, 2) }) }));
    // Past the impact cooldown but inside the caption one: no second word, still debris.
    juice.update(frame({ dt: 0.2, events: events({ hit: hit('smash', 6, 1, 2) }) }));

    expect(overlay.puff).toHaveBeenCalledTimes(1);
    expect(effects.burst).toHaveBeenCalledTimes(1);
  });

  it('coalesces a pinned car into one impact and one word, then resets', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);
    const ev = events({ hit: hit('solid', 20) });

    for (let i = 0; i < 4; i++) juice.update(frame({ events: ev, hitX: 0.5, hitY: 0 }));
    expect(overlay.puff).toHaveBeenCalledTimes(1);
    expect(rig.hitStop).toHaveBeenCalledTimes(1);

    juice.reset();
    juice.update(frame({ events: ev, hitX: 0.5, hitY: 0 }));
    expect(overlay.puff).toHaveBeenCalledTimes(2);
  });

  it('punches once when a drift starts', () => {
    const rig = fakeRig();
    const juice = createJuice(rig, fakeOverlay());

    for (const drifting of [false, true, true, true]) {
      juice.update(frame({ drifting }));
    }
    expect(rig.punch).toHaveBeenCalledTimes(1);
  });

  it('fires one VRRROOM! and punches the camera on a clean-exit burst', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);

    juice.update(frame());
    juice.update(frame({ boost: 0.45, boostTarget: 1 }));
    juice.update(frame({ boost: 0.6, boostTarget: 0.8 }));
    juice.update(frame({ boost: 0.66, boostTarget: 0.64 }));

    expect(overlay.fire).toHaveBeenCalledTimes(1);
    const [word, strength] = overlay.fire.mock.calls[0]!;
    expect(word).toBe('VRRROOM!');
    expect(strength).toBeCloseTo(HANDLING.boostMax);
    expect(rig.punch).toHaveBeenCalledTimes(1);
    expect(rig.punch).toHaveBeenCalledWith(0.25);
  });

  it('ignores a burst too small to letter', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);

    juice.update(frame({ boost: 0.05, boostTarget: 0.2 }));

    expect(overlay.fire).not.toHaveBeenCalled();
    expect(rig.punch).not.toHaveBeenCalled();
  });

  it('never re-fires while a burst decays or after a respawn', () => {
    const overlay = fakeOverlay();
    const juice = createJuice(fakeRig(), overlay);

    juice.update(frame({ boost: 0.3, boostTarget: 1 }));
    juice.update(frame({ boost: 0.7, boostTarget: 0.5 }));
    juice.update(frame({ boost: 0.5, boostTarget: 0.25 }));
    expect(overlay.fire).toHaveBeenCalledTimes(1);

    juice.reset();
    juice.update(frame({ boost: 0, boostTarget: 0 }));
    // A respawn that clears the boost but leaves a stale target must stay silent.
    juice.update(frame({ boost: 0, boostTarget: 0.6 }));
    juice.update(frame({ boost: 0.02, boostTarget: 0.05 }));
    expect(overlay.fire).toHaveBeenCalledTimes(1);
  });

  it('fires again on the next clean exit', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);

    juice.update(frame({ boost: 0.3, boostTarget: 1 }));
    juice.update(frame({ boost: 0, boostTarget: 0 }));
    juice.update(frame({ boost: 0.2, boostTarget: 0.7 }));

    expect(overlay.fire).toHaveBeenCalledTimes(2);
    expect(rig.punch).toHaveBeenCalledTimes(2);
  });

  it('keeps the autopilot words but not the player landing shake', () => {
    const rig = fakeRig();
    const overlay = fakeOverlay();
    const juice = createJuice(rig, overlay);
    const pose = createPose();
    pose.justLanded = true;
    pose.impact = 9;

    juice.update(frame({ pose, events: null }));

    expect(overlay.fire).toHaveBeenCalledWith('WHAM!', expect.any(Number), 0, 0.1);
    expect(rig.shake).not.toHaveBeenCalled();
    expect(rig.hitStop).not.toHaveBeenCalled();
  });

  it('thumps the landing impact', () => {
    const audio = fakeAudio();
    const juice = createJuice(fakeRig(), fakeOverlay(), audio);
    const pose = createPose();
    pose.justLanded = true;
    pose.impact = 9;

    juice.update(frame({ pose, events: events({ landed: true, hard: true, impact: 9 }) }));

    expect(audio.thump).toHaveBeenCalledWith(9);
  });

  it('thumps a solid hit at its strength and a smash lighter', () => {
    const audio = fakeAudio();
    const juice = createJuice(fakeRig(), fakeOverlay(), audio);
    juice.update(frame({ events: events({ hit: hit('solid', 12) }) }));
    expect(audio.thump).toHaveBeenCalledWith(12);

    const smashAudio = fakeAudio();
    const smashJuice = createJuice(fakeRig(), fakeOverlay(), smashAudio);
    smashJuice.update(frame({ events: events({ hit: hit('smash', 12) }) }));
    const strength = smashAudio.thump.mock.calls[0]![0] as number;
    expect(strength).toBeGreaterThan(0);
    expect(strength).toBeLessThan(12);
  });

  it('thumps a pinned impact once', () => {
    const audio = fakeAudio();
    const juice = createJuice(fakeRig(), fakeOverlay(), audio);
    const ev = events({ hit: hit('solid', 20) });

    for (let i = 0; i < 4; i++) juice.update(frame({ events: ev }));

    expect(audio.thump).toHaveBeenCalledTimes(1);
  });
});
