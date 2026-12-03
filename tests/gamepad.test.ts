/**
 * Game controller input: dead zone, mapping, edge detection, hold-to-repeat
 * and fail-soft behaviour of the Gamepad API poller.
 */

import { describe, expect, it, vi } from 'vitest';
import { GAMEPAD } from '../src/config/GamepadConfig';
import {
  applyRadialDeadZone,
  decodeHat,
  GamepadInput,
  type GamepadLike,
} from '../src/input/GamepadInput';
import { readSteering } from '../src/game/Player';

interface FakePad {
  connected: boolean;
  mapping: string;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
  vibrationActuator?: GamepadLike['vibrationActuator'];
}

function pad(mapping = 'standard', buttonCount = 17, axisCount = 4): FakePad {
  return {
    connected: true,
    mapping,
    axes: new Array<number>(axisCount).fill(0),
    buttons: Array.from({ length: buttonCount }, () => ({ pressed: false, value: 0 })),
  };
}

function press(p: FakePad, index: number, down = true): void {
  p.buttons[index] = { pressed: down, value: down ? 1 : 0 };
}

function setup(...pads: (FakePad | null)[]): { input: GamepadInput; pads: (FakePad | null)[] } {
  const list = pads;
  return { input: new GamepadInput(() => list), pads: list };
}

const B = GAMEPAD.BUTTON;

describe('radial dead zone', () => {
  const out = { x: 0, y: 0 };

  it('reads zero inside the dead zone', () => {
    applyRadialDeadZone(0.1, -0.1, 0.18, 0.95, out);
    expect(out).toEqual({ x: 0, y: 0 });
  });

  it('rises from zero at the edge and reaches 1 at the outer zone, keeping direction', () => {
    applyRadialDeadZone(0.19, 0, 0.18, 0.95, out);
    expect(out.x).toBeGreaterThan(0);
    expect(out.x).toBeLessThan(0.02);

    applyRadialDeadZone(0.95, 0, 0.18, 0.95, out);
    expect(out.x).toBeCloseTo(1, 6);

    applyRadialDeadZone(0.8, 0.8, 0.18, 0.95, out);
    expect(Math.hypot(out.x, out.y)).toBeCloseTo(1, 6);
    expect(out.x).toBeCloseTo(out.y, 6);
  });

  it('treats non-finite axes as centred', () => {
    applyRadialDeadZone(Number.NaN, Number.POSITIVE_INFINITY, 0.18, 0.95, out);
    expect(out).toEqual({ x: 0, y: 0 });
  });
});

describe('hat axis decoding', () => {
  it('decodes the eight positions clockwise from up', () => {
    const step = 2 / 7;
    const expected = [
      [0, 1],
      [1, 1],
      [1, 0],
      [1, -1],
      [0, -1],
      [-1, -1],
      [-1, 0],
      [-1, 1],
    ];
    expected.forEach((position, index) => {
      expect(decodeHat(-1 + index * step)).toEqual(position);
    });
  });

  it('reads neutral values and an analog axis at rest as nothing', () => {
    expect(decodeHat(3.2857)).toBeNull();
    expect(decodeHat(1.2857)).toBeNull();
    expect(decodeHat(0)).toBeNull();
    expect(decodeHat(Number.NaN)).toBeNull();
  });
});

describe('gamepad steering', () => {
  it('steers with the left stick, up positive', () => {
    const p = pad();
    const { input } = setup(p);
    p.axes[0] = 1;
    p.axes[1] = 0;
    expect(input.poll(0).x).toBeCloseTo(1);
    p.axes[0] = 0;
    p.axes[1] = -1; // stick pushed up
    const frame = input.poll(16);
    expect(frame.y).toBeCloseTo(1);
    expect(frame.x).toBe(0);
  });

  it('ignores stick drift inside the dead zone', () => {
    const p = pad();
    const { input } = setup(p);
    p.axes[0] = 0.1;
    p.axes[1] = 0.12;
    const frame = input.poll(0);
    expect(frame.x).toBe(0);
    expect(frame.y).toBe(0);
  });

  it('steers with the D-pad at full speed, diagonals at unit length', () => {
    const p = pad();
    const { input } = setup(p);
    press(p, B.DPAD_LEFT);
    expect(input.poll(0).x).toBe(-1);
    press(p, B.DPAD_UP);
    const frame = input.poll(16);
    expect(Math.hypot(frame.x, frame.y)).toBeCloseTo(1, 6);
    expect(frame.x).toBeLessThan(0);
    expect(frame.y).toBeGreaterThan(0);
  });

  it('never exceeds unit length with stick and D-pad together', () => {
    const p = pad();
    const { input } = setup(p);
    p.axes[0] = 1;
    press(p, B.DPAD_UP);
    const frame = input.poll(0);
    expect(Math.hypot(frame.x, frame.y)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('feeds the player through the same steering path as every other source', () => {
    const p = pad();
    const { input } = setup(p);
    p.axes[0] = 1;
    const frame = input.poll(0);
    const steering = readSteering(
      { up: false, down: false, left: false, right: false, axisX: frame.x, axisY: frame.y },
      { horizontal: 0, vertical: 0 },
    );
    expect(steering.horizontal).toBeCloseTo(1);
  });

  it('uses the most deflected stick when several pads are connected, skipping empty slots', () => {
    const idle = pad();
    const active = pad();
    idle.axes[0] = 0.2;
    active.axes[0] = -0.9;
    const { input } = setup(null, idle, active);
    const frame = input.poll(0);
    expect(frame.connected).toBe(2);
    expect(frame.x).toBeLessThan(-0.8);
  });

  it('ignores disconnected pads', () => {
    const p = pad();
    p.connected = false;
    p.axes[0] = 1;
    const { input } = setup(p);
    const frame = input.poll(0);
    expect(frame.connected).toBe(0);
    expect(frame.x).toBe(0);
  });
});

describe('gamepad buttons', () => {
  it('maps the standard layout to actions on press, not while held', () => {
    const p = pad();
    const { input } = setup(p);
    press(p, B.SOUTH);
    press(p, B.EAST);
    press(p, B.START);
    press(p, B.LB);
    press(p, B.RB);
    expect([...input.poll(0).actions].sort()).toEqual(
      ['back', 'confirm', 'nextTab', 'prevTab', 'start'].sort(),
    );
    // Still held: nothing new.
    expect(input.poll(16).actions).toEqual([]);
    // Released and pressed again: fires again.
    press(p, B.SOUTH, false);
    input.poll(32);
    press(p, B.SOUTH);
    expect(input.poll(48).actions).toEqual(['confirm']);
  });

  it('counts an analog value past the threshold as pressed', () => {
    const p = pad();
    const { input } = setup(p);
    p.buttons[B.SOUTH] = { pressed: false, value: 0.8 };
    expect(input.poll(0).actions).toEqual(['confirm']);
  });

  it('merges buttons across pads without double firing', () => {
    const a = pad();
    const b = pad();
    const { input } = setup(a, b);
    press(a, B.START);
    press(b, B.START);
    expect(input.poll(0).actions).toEqual(['start']);
  });

  it('does not treat face buttons or triggers as steering', () => {
    const p = pad();
    const { input } = setup(p);
    press(p, B.NORTH);
    press(p, B.WEST);
    press(p, B.LT);
    press(p, B.RT);
    const frame = input.poll(0);
    expect(frame.x).toBe(0);
    expect(frame.y).toBe(0);
    expect(frame.actions).toEqual([]);
  });
});

describe('gamepad menu navigation', () => {
  it('turns a D-pad press into one direction, repeating while held', () => {
    const p = pad();
    const { input } = setup(p);
    press(p, B.DPAD_DOWN);
    expect(input.poll(0).actions).toEqual(['down']);
    expect(input.poll(100).actions).toEqual([]);
    expect(input.poll(GAMEPAD.NAV_REPEAT_DELAY_MS).actions).toEqual(['down']);
    expect(input.poll(GAMEPAD.NAV_REPEAT_DELAY_MS + 50).actions).toEqual([]);
    expect(
      input.poll(GAMEPAD.NAV_REPEAT_DELAY_MS + GAMEPAD.NAV_REPEAT_INTERVAL_MS).actions,
    ).toEqual(['down']);
    press(p, B.DPAD_DOWN, false);
    expect(input.poll(2000).actions).toEqual([]);
  });

  it('navigates with the stick using press and release thresholds', () => {
    const p = pad();
    const { input } = setup(p);
    p.axes[0] = 0.4; // under the press threshold
    expect(input.poll(0).actions).toEqual([]);
    p.axes[0] = 0.7;
    expect(input.poll(16).actions).toEqual(['right']);
    // Easing back, but still above release: held, no new press.
    p.axes[0] = 0.45;
    expect(input.poll(32).actions).toEqual([]);
    p.axes[0] = 0.2;
    input.poll(48);
    p.axes[0] = 0.7;
    expect(input.poll(64).actions).toEqual(['right']);
  });

  it('reads stick up as up', () => {
    const p = pad();
    const { input } = setup(p);
    p.axes[1] = -0.9;
    expect(input.poll(0).actions).toEqual(['up']);
  });

  it('suppresses a direction held across a screen change until it is released', () => {
    const p = pad();
    const { input } = setup(p);
    p.axes[1] = -1; // steering up during a run
    input.poll(0);
    input.suppressHeld();
    expect(input.poll(GAMEPAD.NAV_REPEAT_DELAY_MS + 10).actions).toEqual([]);
    expect(input.poll(GAMEPAD.NAV_REPEAT_DELAY_MS * 3).actions).toEqual([]);
    p.axes[1] = 0;
    input.poll(2000);
    p.axes[1] = -1;
    expect(input.poll(2016).actions).toEqual(['up']);
  });
});

describe('non-standard controllers', () => {
  it('uses the hat axis as a D-pad once it has shown its neutral value', () => {
    const p = pad('', 12, 10);
    const { input } = setup(p);
    p.axes[9] = 3.2857; // neutral
    expect(input.poll(0).actions).toEqual([]);
    p.axes[9] = -1; // up
    const frame = input.poll(16);
    expect(frame.actions).toEqual(['up']);
    expect(frame.y).toBe(1);
  });

  it('never reads an axis resting at -1 as a held D-pad', () => {
    const p = pad('', 12, 10);
    const { input } = setup(p);
    p.axes[9] = -1;
    for (let t = 0; t < 1000; t += 16) {
      const frame = input.poll(t);
      expect(frame.actions).toEqual([]);
      expect(frame.y).toBe(0);
    }
  });

  it('still steers with axes 0 and 1 and confirms with button 0', () => {
    const p = pad('', 12, 4);
    const { input } = setup(p);
    p.axes[0] = -1;
    press(p, 0);
    const frame = input.poll(0);
    expect(frame.x).toBeCloseTo(-1);
    expect(frame.actions).toContain('confirm');
  });
});

describe('fail-soft', () => {
  it('reads nothing when the API throws or is missing', () => {
    const throwing = new GamepadInput(() => {
      throw new Error('SecurityError');
    });
    expect(() => throwing.poll(0)).not.toThrow();
    expect(throwing.poll(0).connected).toBe(0);

    const missing = new GamepadInput(() => null);
    expect(missing.poll(0).x).toBe(0);
  });

  it('rumbles only pads that support it and swallows refusals', async () => {
    const supported = pad();
    const playEffect = vi.fn(() => Promise.reject(new Error('busy')));
    supported.vibrationActuator = { playEffect };
    const plain = pad();
    const { input } = setup(supported, plain);
    expect(input.poll(0).rumble).toBe(true);
    expect(() => input.rumble(GAMEPAD.RUMBLE_COLLISION)).not.toThrow();
    expect(playEffect).toHaveBeenCalledTimes(1);
    expect(playEffect).toHaveBeenCalledWith(
      'dual-rumble',
      expect.objectContaining({ duration: GAMEPAD.RUMBLE_COLLISION.duration }),
    );
    await Promise.resolve();
  });
});
