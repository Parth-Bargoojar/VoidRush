/**
 * VOIDRUSH — physical controller input through the Gamepad API.
 *
 * The Gamepad API has no input events: a pad's state has to be read every
 * frame. `poll` is called once per animation frame, before the simulation
 * steps, and returns
 *
 *   - an analog steering vector (left stick + D-pad, unit length at most), and
 *   - the discrete actions that happened since the last poll: menu directions
 *     (with hold-to-repeat), select, back, start and tab switching.
 *
 * It owns no listeners and touches no DOM, so it can be polled from any loop
 * and tested with fake pads. Several connected pads act as one: buttons are
 * merged and the most-deflected stick steers.
 *
 * Mapping (W3C standard layout; positional, so it is the same on Xbox,
 * PlayStation and Nintendo pads): see GamepadConfig.
 */

import { GAMEPAD } from '../config/GamepadConfig';
import { clamp } from '../utils/MathUtils';

export type NavDirection = 'up' | 'down' | 'left' | 'right';
export type GamepadAction = NavDirection | 'confirm' | 'back' | 'start' | 'prevTab' | 'nextTab';

/** The subset of the DOM `Gamepad` this module reads, so tests can fake it. */
export interface GamepadLike {
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly vibrationActuator?: {
    playEffect?: (type: string, params: Record<string, number>) => Promise<unknown>;
  } | null;
}

export type GamepadSource = () => ArrayLike<GamepadLike | null> | null | undefined;

export interface GamepadFrame {
  /** Steering, right positive, each in [-1, 1], vector length at most 1. */
  x: number;
  /** Steering, up positive. */
  y: number;
  /** Actions since the previous poll, oldest first. Reused between polls. */
  readonly actions: GamepadAction[];
  /** Pads currently connected. */
  connected: number;
  /** True when at least one connected pad can rumble. */
  rumble: boolean;
}

export interface Rumble {
  readonly duration: number;
  readonly strong: number;
  readonly weak: number;
}

/**
 * Radial dead zone with rescaling. Inside `inner` the stick reads zero; from
 * `inner` to `outer` the magnitude rises linearly from 0 to 1, keeping the
 * stick's direction, so small corrections stay precise and there is no step
 * at the edge of the dead zone. Writes into `out` and returns it.
 */
export function applyRadialDeadZone(
  x: number,
  y: number,
  inner: number,
  outer: number,
  out: { x: number; y: number },
): { x: number; y: number } {
  const sx = Number.isFinite(x) ? x : 0;
  const sy = Number.isFinite(y) ? y : 0;
  const magnitude = Math.hypot(sx, sy);
  if (magnitude <= inner || magnitude === 0) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const scaled = clamp((magnitude - inner) / Math.max(outer - inner, 1e-6), 0, 1);
  out.x = (sx / magnitude) * scaled;
  out.y = (sy / magnitude) * scaled;
  return out;
}

/** The eight hat positions, clockwise from up, as [x right, y up]. */
const HAT_POSITIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
];
/** A hat value must sit this close to one of its eight steps to count. */
const HAT_TOLERANCE = 0.05;

/**
 * Decodes a D-pad reported as a single hat axis (non-standard pads): eight
 * evenly spaced values from -1 (up) clockwise to 1 (up-left), anything else
 * neutral. Returns [x, y] with y up, or null when neutral or not a hat value,
 * so an ordinary analog axis resting at 0 never reads as a press.
 */
export function decodeHat(value: number): readonly [number, number] | null {
  if (!Number.isFinite(value) || value < -1 - HAT_TOLERANCE || value > 1 + HAT_TOLERANCE) {
    return null;
  }
  const position = ((value + 1) * 7) / 2;
  const index = Math.round(position);
  if (Math.abs(position - index) * (2 / 7) > HAT_TOLERANCE) return null;
  return HAT_POSITIONS[index] ?? null;
}

function pressed(pad: GamepadLike, index: number): boolean {
  const button = pad.buttons[index];
  if (!button) return false;
  return button.pressed || button.value > GAMEPAD.BUTTON_THRESHOLD;
}

/** Everything read from the connected pads in one poll, merged. */
interface Sample {
  stickX: number;
  stickY: number;
  stickMagnitude: number;
  dpadX: number;
  dpadY: number;
  confirm: boolean;
  back: boolean;
  start: boolean;
  prevTab: boolean;
  nextTab: boolean;
}

type ButtonAction = 'confirm' | 'back' | 'start' | 'prevTab' | 'nextTab';
const BUTTON_ACTIONS: readonly ButtonAction[] = ['confirm', 'back', 'start', 'prevTab', 'nextTab'];

const defaultSource: GamepadSource = () => {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
  // Throws a SecurityError where a permissions policy blocks the API.
  return navigator.getGamepads() as ArrayLike<GamepadLike | null>;
};

export class GamepadInput {
  private readonly source: GamepadSource;
  private readonly frame: GamepadFrame = { x: 0, y: 0, actions: [], connected: 0, rumble: false };
  private readonly sample: Sample = {
    stickX: 0,
    stickY: 0,
    stickMagnitude: 0,
    dpadX: 0,
    dpadY: 0,
    confirm: false,
    back: false,
    start: false,
    prevTab: false,
    nextTab: false,
  };
  private readonly previous: Record<ButtonAction, boolean> = {
    confirm: false,
    back: false,
    start: false,
    prevTab: false,
    nextTab: false,
  };
  private readonly scratch = { x: 0, y: 0 };
  /** Per pad slot: whether its hat axis has shown a neutral value yet. */
  private readonly hatConfirmed: boolean[] = [];

  private navHeld: NavDirection | null = null;
  private navFromStick = false;
  private navNextRepeat = 0;
  /** A direction held across a screen change must be released before it acts. */
  private navBlocked = false;

  constructor(source: GamepadSource = defaultSource) {
    this.source = source;
  }

  /** Reads every pad. Call once per animation frame; `nowMs` is a monotonic clock. */
  poll(nowMs: number): GamepadFrame {
    const frame = this.frame;
    frame.actions.length = 0;
    this.read();
    const sample = this.sample;

    // Steering: the stick through its dead zone, plus the D-pad, clamped to
    // unit length so pressing both is never faster than either.
    const stick = applyRadialDeadZone(
      sample.stickX,
      sample.stickY,
      GAMEPAD.STICK_DEAD_ZONE,
      GAMEPAD.STICK_OUTER_ZONE,
      this.scratch,
    );
    let x = stick.x;
    let y = stick.y;
    if (sample.dpadX !== 0 || sample.dpadY !== 0) {
      const length = Math.hypot(sample.dpadX, sample.dpadY);
      x += sample.dpadX / length;
      y += sample.dpadY / length;
      const total = Math.hypot(x, y);
      if (total > 1) {
        x /= total;
        y /= total;
      }
    }
    frame.x = clamp(x, -1, 1);
    frame.y = clamp(y, -1, 1);

    this.updateNavigation(nowMs);

    for (const action of BUTTON_ACTIONS) {
      const down = sample[action];
      if (down && !this.previous[action]) frame.actions.push(action);
      this.previous[action] = down;
    }
    return frame;
  }

  /**
   * Call when the screen changes. Anything still held from the previous screen
   * (a stick pushed while the run ended, say) must be released before it can
   * act on the new one. Buttons already need a fresh press; this covers the
   * hold-to-repeat of directions.
   */
  suppressHeld(): void {
    if (this.navHeld !== null) this.navBlocked = true;
  }

  /** Plays a short rumble on every pad that supports it. Never throws. */
  rumble(effect: Rumble): void {
    const pads = this.pads();
    if (!pads) return;
    for (let i = 0; i < pads.length; i += 1) {
      const pad = pads[i];
      const actuator = pad?.connected ? pad.vibrationActuator : null;
      if (!actuator || typeof actuator.playEffect !== 'function') continue;
      try {
        void actuator
          .playEffect('dual-rumble', {
            startDelay: 0,
            duration: effect.duration,
            strongMagnitude: effect.strong,
            weakMagnitude: effect.weak,
          })
          .catch(() => undefined);
      } catch {
        // Rumble is decoration; a pad that refuses it changes nothing.
      }
    }
  }

  private pads(): ArrayLike<GamepadLike | null> | null {
    try {
      return this.source() ?? null;
    } catch {
      return null;
    }
  }

  private read(): void {
    const sample = this.sample;
    sample.stickX = 0;
    sample.stickY = 0;
    sample.stickMagnitude = 0;
    sample.dpadX = 0;
    sample.dpadY = 0;
    sample.confirm = false;
    sample.back = false;
    sample.start = false;
    sample.prevTab = false;
    sample.nextTab = false;

    let connected = 0;
    let rumble = false;
    let dpadUp = false;
    let dpadDown = false;
    let dpadLeft = false;
    let dpadRight = false;

    const pads = this.pads();
    if (pads) {
      const B = GAMEPAD.BUTTON;
      for (let i = 0; i < pads.length; i += 1) {
        const pad = pads[i];
        if (!pad || !pad.connected) {
          this.hatConfirmed[i] = false;
          continue;
        }
        connected += 1;
        if (pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
          rumble = true;
        }

        // Left stick, Y flipped so that up is positive.
        const ax = pad.axes[0] ?? 0;
        const ay = -(pad.axes[1] ?? 0);
        const magnitude = Number.isFinite(ax) && Number.isFinite(ay) ? Math.hypot(ax, ay) : 0;
        if (magnitude > sample.stickMagnitude) {
          sample.stickX = ax;
          sample.stickY = ay;
          sample.stickMagnitude = magnitude;
        }

        if (pad.mapping === 'standard') {
          dpadUp ||= pressed(pad, B.DPAD_UP);
          dpadDown ||= pressed(pad, B.DPAD_DOWN);
          dpadLeft ||= pressed(pad, B.DPAD_LEFT);
          dpadRight ||= pressed(pad, B.DPAD_RIGHT);
        } else {
          // Only an axis seen resting at a hat's neutral value (> 1) is
          // trusted as a hat, so an analog axis or trigger resting at -1 can
          // never read as a held D-pad.
          const raw = pad.axes[GAMEPAD.HAT_AXIS] ?? Number.NaN;
          if (raw > 1 + HAT_TOLERANCE) this.hatConfirmed[i] = true;
          const hat = this.hatConfirmed[i] ? decodeHat(raw) : null;
          if (hat) {
            dpadUp ||= hat[1] > 0;
            dpadDown ||= hat[1] < 0;
            dpadLeft ||= hat[0] < 0;
            dpadRight ||= hat[0] > 0;
          }
        }

        sample.confirm ||= pressed(pad, B.SOUTH);
        sample.back ||= pressed(pad, B.EAST);
        sample.start ||= pressed(pad, B.START);
        sample.prevTab ||= pressed(pad, B.LB);
        sample.nextTab ||= pressed(pad, B.RB);
      }
    }

    // Opposite directions held together cancel out.
    sample.dpadX = (dpadRight ? 1 : 0) - (dpadLeft ? 1 : 0);
    sample.dpadY = (dpadUp ? 1 : 0) - (dpadDown ? 1 : 0);
    this.frame.connected = connected;
    this.frame.rumble = rumble;
  }

  /** Turns the D-pad or stick into menu directions, with hold-to-repeat. */
  private updateNavigation(nowMs: number): void {
    const sample = this.sample;
    let direction: NavDirection | null = null;
    let fromStick = false;

    if (sample.dpadX !== 0 || sample.dpadY !== 0) {
      direction = dominant(sample.dpadX, sample.dpadY);
    } else {
      const { stickX, stickY } = sample;
      // Keep a held stick direction until it falls back under the release
      // threshold, so a stick hovering near the press threshold cannot chatter.
      if (this.navHeld !== null && this.navFromStick) {
        const along = component(this.navHeld, stickX, stickY);
        if (along > GAMEPAD.NAV_RELEASE) {
          direction = this.navHeld;
          fromStick = true;
        }
      }
      if (direction === null) {
        const candidate = dominant(stickX, stickY);
        if (candidate && component(candidate, stickX, stickY) >= GAMEPAD.NAV_PRESS) {
          direction = candidate;
          fromStick = true;
        }
      }
    }

    if (direction === null) {
      this.navHeld = null;
      this.navFromStick = false;
      this.navBlocked = false;
      return;
    }

    if (direction !== this.navHeld) {
      this.navHeld = direction;
      this.navFromStick = fromStick;
      this.navNextRepeat = nowMs + GAMEPAD.NAV_REPEAT_DELAY_MS;
      if (!this.navBlocked) this.frame.actions.push(direction);
      return;
    }

    this.navFromStick = fromStick;
    if (!this.navBlocked && nowMs >= this.navNextRepeat) {
      this.frame.actions.push(direction);
      this.navNextRepeat = nowMs + GAMEPAD.NAV_REPEAT_INTERVAL_MS;
    }
  }
}

/** The direction along the larger component; vertical wins a tie. */
function dominant(x: number, y: number): NavDirection | null {
  if (x === 0 && y === 0) return null;
  if (Math.abs(y) >= Math.abs(x)) return y > 0 ? 'up' : 'down';
  return x > 0 ? 'right' : 'left';
}

/** How far (x, y) points along a direction; y is up-positive. */
function component(direction: NavDirection, x: number, y: number): number {
  switch (direction) {
    case 'up':
      return y;
    case 'down':
      return -y;
    case 'left':
      return -x;
    case 'right':
      return x;
  }
}
