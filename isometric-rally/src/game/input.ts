/** Full-lock drag, CSS px: ~12 mm, the research's number for a thumb. */
export const STEER_RANGE_PX = 72;
/** A thumb cannot reach 72 px on a tiny screen without leaving the half. */
export const STEER_RANGE_MIN_PX = 48;
export const STEER_RANGE_FRACTION = 0.2;
/** Thumb jitter below this, CSS px, must not steer. */
export const STEER_DEAD_ZONE_PX = 8;
export const SENSITIVITY_MIN = 0.6;
export const SENSITIVITY_MAX = 1.6;
/**
 * A held arrow tops out here: below HANDLING.flickLock (0.9), so a keyboard player grips
 * through a bend, and slow enough that 0.12 s of rise stays under the flick gate.
 */
export const KEYBOARD_GRIP_STEER = 0.85;
export const KEYBOARD_GRIP_SECONDS = 0.2;
export const KEYBOARD_CENTRE_SECONDS = 0.08;

const GAS_KEYS = new Set(['ArrowUp', 'KeyW', 'Space']);
const LEFT_KEYS = new Set(['ArrowLeft', 'KeyA']);
const RIGHT_KEYS = new Set(['ArrowRight', 'KeyD']);
const BRAKE_KEYS = new Set(['ArrowDown', 'KeyS']);
const SHIFT_KEYS = new Set(['ShiftLeft', 'ShiftRight']);
const RESTART_KEY = 'KeyR';

export interface InputOptions {
  leftHanded?: boolean;
  /** Touch: 0.6–1.6, how far the thumb drags for full lock; 1 = the researched 72 px. */
  sensitivity?: number;
}

export interface InputState {
  throttle: number;
  /** -1 full left … +1 full right, screen-relative. */
  steer: number;
  brake: number;
  /** One-shot: reading it consumes the request. */
  restart: boolean;
  touchActive: boolean;
  /** Indicator positions are CSS px relative to the bound element. */
  steerAnchor: { x: number; y: number } | null;
  steerPos: { x: number; y: number } | null;
  gasPos: { x: number; y: number } | null;
}

export interface InputCore {
  readonly state: InputState;
  /** Returns true when this pointer took a role (and should be captured). */
  pointerDown(id: number, x: number, y: number, w: number, h: number, onUi?: boolean): boolean;
  pointerMove(id: number, x: number, y: number): void;
  pointerUp(id: number): void;
  keyDown(code: string, repeat?: boolean): void;
  keyUp(code: string): void;
  clear(): void;
  update(dt: number): void;
  setLeftHanded(leftHanded: boolean): void;
}

export interface BoundInput {
  readonly state: InputState;
  update(dt: number): void;
  setLeftHanded(leftHanded: boolean): void;
  dispose(): void;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function approach(value: number, target: number, step: number): number {
  return value < target ? Math.min(value + step, target) : Math.max(value - step, target);
}

export function steerRangeFor(w: number, h: number): number {
  return Math.max(
    STEER_RANGE_MIN_PX,
    Math.min(STEER_RANGE_PX, STEER_RANGE_FRACTION * Math.min(w, h)),
  );
}

export function createInputCore(opts: InputOptions = {}): InputCore {
  let leftHanded = opts.leftHanded ?? false;
  const rawSensitivity = opts.sensitivity ?? 1;
  const sensitivity = Number.isFinite(rawSensitivity)
    ? clamp(rawSensitivity, SENSITIVITY_MIN, SENSITIVITY_MAX)
    : 1;

  const anchor = { x: 0, y: 0 };
  const steerPos = { x: 0, y: 0 };
  const gasPos = { x: 0, y: 0 };

  const state: InputState = {
    throttle: 0,
    steer: 0,
    brake: 0,
    restart: false,
    touchActive: false,
    steerAnchor: null,
    steerPos: null,
    gasPos: null,
  };

  let restartPending = false;
  // Keep the request nailed to the state object rather than a second flag the caller
  // would have to remember to drain.
  Object.defineProperty(state, 'restart', {
    enumerable: true,
    get(): boolean {
      const pending = restartPending;
      restartPending = false;
      return pending;
    },
    set(value: boolean) {
      restartPending = value;
    },
  });

  let steerPointer: number | null = null;
  let gasPointer: number | null = null;
  /** Drag distance for full lock, CSS px; the anchor chases at exactly this. */
  let steerLock = STEER_RANGE_PX;
  let steerTravel = STEER_RANGE_PX - STEER_DEAD_ZONE_PX;
  let touchSteer = 0;
  let keyboardSteer = 0;

  const gasKeys = new Set<string>();
  const leftKeys = new Set<string>();
  const rightKeys = new Set<string>();
  const brakeKeys = new Set<string>();
  const shiftKeys = new Set<string>();

  function keyboardTarget(): number {
    const left = leftKeys.size > 0;
    const right = rightKeys.size > 0;
    if (left === right) return 0;
    return right ? 1 : -1;
  }

  function sync(): void {
    state.throttle = gasPointer !== null || gasKeys.size > 0 ? 1 : 0;
    state.steer = steerPointer !== null ? touchSteer : keyboardSteer;
    state.brake = brakeKeys.size > 0 ? 1 : 0;
    state.touchActive = steerPointer !== null || gasPointer !== null;
    state.steerAnchor = steerPointer !== null ? anchor : null;
    state.steerPos = steerPointer !== null ? steerPos : null;
    state.gasPos = gasPointer !== null ? gasPos : null;
  }

  function pointerDown(
    id: number,
    x: number,
    y: number,
    w: number,
    h: number,
    onUi = false,
  ): boolean {
    if (onUi) return false;
    const gasSide = leftHanded ? x < w / 2 : x >= w / 2;
    if (gasSide) {
      if (gasPointer !== null) return false;
      gasPointer = id;
      gasPos.x = x;
      gasPos.y = y;
    } else {
      if (steerPointer !== null) return false;
      steerPointer = id;
      // Sensitivity stretches the drag for full lock rather than capping the lock: a
      // touch player on 0.6 must still be able to wind the wheel all the way in.
      steerTravel = Math.max(1, steerRangeFor(w, h) - STEER_DEAD_ZONE_PX) / sensitivity;
      steerLock = STEER_DEAD_ZONE_PX + steerTravel;
      anchor.x = x;
      anchor.y = y;
      steerPos.x = x;
      steerPos.y = y;
      touchSteer = 0;
    }
    sync();
    return true;
  }

  function pointerMove(id: number, x: number, y: number): void {
    if (id === steerPointer) {
      steerPos.x = x;
      steerPos.y = y;
      // Per-axis drag-along: the anchor chases the finger so the very next move the
      // other way leaves the dead zone, while vertical drift never eats horizontal lock.
      if (x - anchor.x > steerLock) anchor.x = x - steerLock;
      else if (x - anchor.x < -steerLock) anchor.x = x + steerLock;
      if (y - anchor.y > steerLock) anchor.y = y - steerLock;
      else if (y - anchor.y < -steerLock) anchor.y = y + steerLock;
      const dx = x - anchor.x;
      const drag = Math.abs(dx) - STEER_DEAD_ZONE_PX;
      touchSteer = drag <= 0 ? 0 : clamp((Math.sign(dx) * drag) / steerTravel, -1, 1);
      sync();
    } else if (id === gasPointer) {
      gasPos.x = x;
      gasPos.y = y;
      sync();
    }
  }

  function pointerUp(id: number): void {
    if (id === steerPointer) {
      steerPointer = null;
      touchSteer = 0;
    } else if (id === gasPointer) {
      gasPointer = null;
    } else return;
    sync();
  }

  function keyDown(code: string, repeat = false): void {
    if (repeat) return;
    if (GAS_KEYS.has(code)) gasKeys.add(code);
    else if (LEFT_KEYS.has(code)) leftKeys.add(code);
    else if (RIGHT_KEYS.has(code)) rightKeys.add(code);
    else if (BRAKE_KEYS.has(code)) brakeKeys.add(code);
    else if (SHIFT_KEYS.has(code)) shiftKeys.add(code);
    else if (code === RESTART_KEY) restartPending = true;
    else return;
    sync();
  }

  function keyUp(code: string): void {
    const known =
      gasKeys.delete(code) ||
      leftKeys.delete(code) ||
      rightKeys.delete(code) ||
      brakeKeys.delete(code) ||
      shiftKeys.delete(code);
    if (!known && code !== RESTART_KEY) return;
    sync();
  }

  function clear(): void {
    steerPointer = null;
    gasPointer = null;
    touchSteer = 0;
    keyboardSteer = 0;
    restartPending = false;
    gasKeys.clear();
    leftKeys.clear();
    rightKeys.clear();
    brakeKeys.clear();
    shiftKeys.clear();
    sync();
  }

  function update(dt: number): void {
    if (dt > 0) {
      const target = keyboardTarget();
      if (target === 0) {
        keyboardSteer = approach(keyboardSteer, 0, dt / KEYBOARD_CENTRE_SECONDS);
      } else if (shiftKeys.size > 0) {
        // Shift is the keyboard flick: full lock now, straight past the grip cap.
        keyboardSteer = target;
      } else {
        // Grip steering: a held arrow winds to 0.85 over 0.2 s and stays there, so the
        // rise gate and the 0.9 lock hold both stay shut.
        keyboardSteer = approach(
          keyboardSteer,
          target * KEYBOARD_GRIP_STEER,
          (dt * KEYBOARD_GRIP_STEER) / KEYBOARD_GRIP_SECONDS,
        );
      }
    }
    sync();
  }

  function setLeftHanded(value: boolean): void {
    leftHanded = value;
  }

  return {
    state,
    pointerDown,
    pointerMove,
    pointerUp,
    keyDown,
    keyUp,
    clear,
    update,
    setLeftHanded,
  };
}

export function bindInput(el: HTMLElement, opts: InputOptions = {}): BoundInput {
  const core = createInputCore(opts);
  let rect = el.getBoundingClientRect();
  const previousTouchAction = el.style.touchAction;
  el.style.touchAction = 'none';

  function refreshRect(): void {
    rect = el.getBoundingClientRect();
  }

  const localPos = { x: 0, y: 0 };

  function local(e: PointerEvent): { x: number; y: number } {
    localPos.x = e.clientX - rect.left;
    localPos.y = e.clientY - rect.top;
    return localPos;
  }

  function onPointerDown(e: PointerEvent): void {
    refreshRect();
    const { x, y } = local(e);
    const target = e.target instanceof Element ? e.target : null;
    const onUi = target?.closest('button, a, [data-ui]') != null;
    const owned = core.pointerDown(
      e.pointerId,
      x,
      y,
      rect.width,
      rect.height,
      onUi,
    );
    if (!owned) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Safari can reject capture for a pointer that has already been released.
    }
  }

  function onPointerMove(e: PointerEvent): void {
    const { x, y } = local(e);
    core.pointerMove(e.pointerId, x, y);
  }

  function onPointerUp(e: PointerEvent): void {
    core.pointerUp(e.pointerId);
  }

  function onKeyDown(e: KeyboardEvent): void {
    core.keyDown(e.code, e.repeat);
  }

  function onKeyUp(e: KeyboardEvent): void {
    core.keyUp(e.code);
  }

  function onBlur(): void {
    core.clear();
  }

  function onVisibility(): void {
    if (document.hidden) core.clear();
  }

  function onContextMenu(e: Event): void {
    e.preventDefault();
  }

  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerup', onPointerUp);
  el.addEventListener('pointercancel', onPointerUp);
  el.addEventListener('lostpointercapture', onPointerUp);
  el.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', refreshRect);
  document.addEventListener('visibilitychange', onVisibility);

  return {
    state: core.state,
    update: (dt) => core.update(dt),
    setLeftHanded: (value) => core.setLeftHanded(value),
    dispose(): void {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('lostpointercapture', onPointerUp);
      el.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', refreshRect);
      document.removeEventListener('visibilitychange', onVisibility);
      el.style.touchAction = previousTouchAction;
      core.clear();
    },
  };
}
