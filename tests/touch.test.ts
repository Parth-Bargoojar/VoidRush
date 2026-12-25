/**
 * Touch support: analog steering, the joystick axis on the input manager, the
 * joystick geometry, the settings fields, and the portrait FOV correction.
 */

import { describe, expect, it } from 'vitest';
import { MOVEMENT } from '../src/config/GameConfig';
import { JOYSTICK } from '../src/config/JoystickConfig';
import { InputManager } from '../src/game/InputManager';
import { createPlayer, stepPlayer } from '../src/game/Player';
import {
  DEFAULT_SETTINGS,
  normaliseSettings,
} from '../src/persistence/SettingsStorage';
import { aspectCorrectedFov } from '../src/rendering/CameraController';
import { assistAxes, expoCurve } from '../src/input/response';
import {
  dragStick,
  inSteeringZone,
  stickRadius,
  stickTravel,
  type Point,
  type StickReading,
} from '../src/ui/joystick';
import type { InputState } from '../src/types';

const DT = 1 / 120;

/** Velocity after holding `input` long enough to reach steady state. */
function settle(input: InputState): { vx: number; vy: number } {
  const player = createPlayer();
  for (let i = 0; i < 240; i += 1) {
    stepPlayer(player, input, DT, 1);
    // Keep the player centred so the wall clamp never zeroes velocity.
    player.x = 0;
    player.y = 0;
  }
  return { vx: player.vx, vy: player.vy };
}

const NONE: InputState = { up: false, down: false, left: false, right: false };

describe('analog steering', () => {
  it('a half-deflected stick flies at about half speed', () => {
    const { vx, vy } = settle({ ...NONE, axisX: 0.5, axisY: 0 });
    expect(vx).toBeCloseTo(MOVEMENT.MAX_LATERAL_SPEED * 0.5, 1);
    expect(vy).toBeCloseTo(0, 5);
  });

  it('positive axisY steers up, like W', () => {
    const stick = settle({ ...NONE, axisY: 1 });
    const key = settle({ ...NONE, up: true });
    expect(stick.vy).toBeCloseTo(key.vy, 5);
  });

  it('stick plus keys can never beat top speed', () => {
    const { vx, vy } = settle({ ...NONE, right: true, up: true, axisX: 1, axisY: 1 });
    expect(Math.hypot(vx, vy)).toBeLessThanOrEqual(MOVEMENT.MAX_LATERAL_SPEED + 1e-6);
  });

  it('out-of-range axis values are clamped', () => {
    const { vx } = settle({ ...NONE, axisX: 50 });
    expect(vx).toBeCloseTo(MOVEMENT.MAX_LATERAL_SPEED, 1);
  });
});

describe('input manager axis', () => {
  it('stores, clamps and clears the joystick axis', () => {
    const manager = new InputManager(
      {
        onPauseToggle: () => undefined,
        onBlur: () => undefined,
        isPlaying: () => true,
      },
      // Never attached, so a bare stand-in for the window is enough.
      {} as Window,
    );
    manager.setAxis(0.4, -2);
    expect(manager.input.axisX).toBeCloseTo(0.4);
    expect(manager.input.axisY).toBe(-1);
    manager.setAxis(Number.NaN, 0.2);
    expect(manager.input.axisX).toBe(0);
    manager.clear();
    expect(manager.input.axisX).toBe(0);
    expect(manager.input.axisY).toBe(0);
  });
});

describe('touch settings', () => {
  it('defaults to an automatic dynamic stick for either thumb, with vibration', () => {
    expect(DEFAULT_SETTINGS.touchControls).toBe('auto');
    expect(DEFAULT_SETTINGS.joystickMode).toBe('dynamic');
    expect(DEFAULT_SETTINGS.joystickSide).toBe('either');
    expect(DEFAULT_SETTINGS.joystickSensitivity).toBe(1);
    expect(DEFAULT_SETTINGS.haptics).toBe(true);
  });

  it('rejects invalid values', () => {
    const settings = normaliseSettings({
      touchControls: 'maybe',
      joystickMode: 7,
      joystickSide: 'up',
      joystickSize: 99,
      joystickSensitivity: -1,
      haptics: 'yes',
    });
    expect(settings.touchControls).toBe(DEFAULT_SETTINGS.touchControls);
    expect(settings.joystickMode).toBe(DEFAULT_SETTINGS.joystickMode);
    expect(settings.joystickSide).toBe(DEFAULT_SETTINGS.joystickSide);
    expect(settings.joystickSize).toBe(JOYSTICK.SIZE_MAX);
    expect(settings.joystickSensitivity).toBe(JOYSTICK.SENSITIVITY_MIN);
    expect(settings.haptics).toBe(DEFAULT_SETTINGS.haptics);
    expect(normaliseSettings({ joystickSize: 0 }).joystickSize).toBe(JOYSTICK.SIZE_MIN);
  });

  it('moves a saved floating stick to the dynamic one and keeps a fixed one', () => {
    expect(normaliseSettings({ joystickMode: 'floating' }).joystickMode).toBe('dynamic');
    expect(normaliseSettings({ joystickMode: 'fixed' }).joystickMode).toBe('fixed');
  });

  it('upgrades settings saved before touch support existed', () => {
    const legacy = { quality: 'high', fov: 80 };
    const settings = normaliseSettings(legacy);
    expect(settings.quality).toBe('high');
    expect(settings.touchControls).toBe('auto');
  });
});

describe('response shaping', () => {
  it('runs from 0 to 1, rising all the way, with a real slope at zero', () => {
    expect(expoCurve(0, 0.3)).toBe(0);
    expect(expoCurve(-1, 0.3)).toBe(0);
    expect(expoCurve(Number.NaN, 0.3)).toBe(0);
    expect(expoCurve(1, 0.3)).toBeCloseTo(1, 12);
    expect(expoCurve(5, 0.3)).toBeCloseTo(1, 12);
    expect(expoCurve(0.01, 0.3)).toBeGreaterThan(0.006);
    for (let t = 0.01; t <= 1; t += 0.01) {
      expect(expoCurve(t, 0.3)).toBeGreaterThan(expoCurve(t - 0.01, 0.3));
    }
  });

  it('straightens nearly straight pushes and leaves diagonals and length alone', () => {
    const near = { x: 1, y: 0.05 };
    assistAxes(near, 0.09);
    expect(near.y).toBe(0);
    expect(near.x).toBeCloseTo(Math.hypot(1, 0.05), 12);
    const diagonal = { x: -0.5, y: 0.5 };
    assistAxes(diagonal, 0.09);
    expect(diagonal.x).toBeCloseTo(-0.5, 12);
    expect(diagonal.y).toBeCloseTo(0.5, 12);
    const zero = { x: 0, y: 0 };
    assistAxes(zero, 0.09);
    expect(zero).toEqual({ x: 0, y: 0 });
  });
});

describe('joystick geometry', () => {
  const R = 50;
  const WIDTH = 844;
  const HEIGHT = 390;

  function drag(
    centre: Point,
    dx: number,
    dy: number,
    { leashed = true, travel = R } = {},
  ): StickReading {
    return dragStick(
      centre,
      centre.x + dx,
      centre.y + dy,
      { radius: R, travel, width: WIDTH, height: HEIGHT },
      leashed,
      { axisX: 9, axisY: 9, knobX: 9, knobY: 9 },
    );
  }
  const middle = (): Point => ({ x: 400, y: 200 });

  it('never steers on touch-down, wherever the thumb lands', () => {
    for (const x of [1, 20, 60, 400, 780, 843]) {
      for (const y of [1, 20, 200, 370, 389]) {
        const { axisX, axisY } = drag({ x, y }, 0, 0);
        expect(axisX).toBe(0);
        expect(axisY).toBe(0);
        // Nor from the tremor of a resting thumb, away from the very edge.
        if (x >= 20 && x <= 780 && y >= 20 && y <= 370) {
          expect(drag({ x, y }, 1, -1).axisX).toBe(0);
        }
      }
    }
  });

  it('shows the knob moving inside the dead zone, without steering', () => {
    const resting = drag(middle(), R * JOYSTICK.DEAD_ZONE * 0.9, 0);
    expect(resting.axisX).toBe(0);
    expect(resting.knobX).toBeGreaterThan(0);
  });

  it('rises from zero past the dead zone to full just inside the rim', () => {
    expect(drag(middle(), R * JOYSTICK.DEAD_ZONE + 0.01, 0).axisX).toBeLessThan(0.01);
    expect(drag(middle(), R * JOYSTICK.OUTER_ZONE, 0).axisX).toBeCloseTo(1, 6);
    let previous = 0;
    for (let d = 0; d <= R; d += 1) {
      const { axisX } = drag(middle(), d, 0);
      expect(axisX).toBeGreaterThanOrEqual(previous);
      previous = axisX;
    }
  });

  it('points up for a thumb above the centre', () => {
    const up = drag(middle(), 0, -R);
    expect(up.axisX).toBeCloseTo(0, 6);
    expect(up.axisY).toBeCloseTo(1, 6);
    expect(Object.is(drag(middle(), R, 0).axisY, 0)).toBe(true);
  });

  it('pins the knob to the rim and never exceeds full speed', () => {
    const far = drag(middle(), R * 1.8, R * 2.4, { leashed: false });
    expect(Math.hypot(far.knobX, far.knobY)).toBeCloseTo(R, 6);
    expect(Math.hypot(far.axisX, far.axisY)).toBeCloseTo(1, 6);
  });

  it('holds the base still through ordinary pushes, then trails on the leash', () => {
    const centre = middle();
    drag(centre, R * (JOYSTICK.LEASH - 0.01), 0);
    expect(centre).toEqual(middle());
    dragStick(
      centre,
      400 + 300,
      200,
      { radius: R, travel: R, width: WIDTH, height: HEIGHT },
      true,
      { axisX: 0, axisY: 0, knobX: 0, knobY: 0 },
    );
    expect(700 - centre.x).toBeCloseTo(R * JOYSTICK.LEASH, 6);
    // Coming back, the ship reverses within the leash plus one push.
    expect(drag(centre, -R, 0).axisX).toBeCloseTo(-1, 6);
    const anchored = middle();
    drag(anchored, 300, 0, { leashed: false });
    expect(anchored).toEqual(middle());
  });

  it('still reaches full speed toward an edge the thumb is close to', () => {
    // 30 px from the left edge: a full push would run off the glass.
    expect(drag({ x: 30, y: 200 }, -27, 0).axisX).toBeCloseTo(-1, 6);
    expect(drag({ x: 400, y: 365 }, 0, 22).axisY).toBeCloseTo(-1, 6);
    // Away from the edge the travel is the usual one.
    expect(drag({ x: 30, y: 200 }, 27, 0).axisX).toBeCloseTo(drag(middle(), 27, 0).axisX, 9);
  });

  it('sensitivity shortens the push to full speed', () => {
    expect(stickTravel(R, 2)).toBe(R / 2);
    expect(stickTravel(R, 99)).toBe(R / JOYSTICK.SENSITIVITY_MAX);
    expect(stickTravel(R, Number.NaN)).toBe(R);
    const quick = drag(middle(), R / 2, 0, { travel: stickTravel(R, 2) });
    expect(quick.axisX).toBeCloseTo(1, 6);
    expect(quick.knobX).toBeCloseTo(R, 6);
  });

  it('never returns NaN for degenerate input', () => {
    const out = dragStick(
      middle(),
      5,
      5,
      { radius: 0, travel: 0, width: 0, height: 0 },
      true,
      { axisX: 1, axisY: 1, knobX: 1, knobY: 1 },
    );
    expect(out).toEqual({ axisX: 0, axisY: 0, knobX: 0, knobY: 0 });
  });

  it('takes either thumb by default, or only the chosen half', () => {
    expect(inSteeringZone(100, 'either', 844)).toBe(true);
    expect(inSteeringZone(800, 'either', 844)).toBe(true);
    expect(inSteeringZone(100, 'left', 844)).toBe(true);
    expect(inSteeringZone(600, 'left', 844)).toBe(false);
    expect(inSteeringZone(600, 'right', 844)).toBe(true);
    expect(inSteeringZone(100, 'right', 844)).toBe(false);
  });

  it('sizes the stick from the setting, within a fifth of the short side', () => {
    expect(stickRadius(1, 844, 390)).toBe(JOYSTICK.RADIUS);
    expect(stickRadius(1.35, 844, 390)).toBeCloseTo(JOYSTICK.RADIUS * 1.35, 6);
    expect(stickRadius(1.35, 640, 320)).toBe(64);
    expect(stickRadius(0.1, 844, 390)).toBe(JOYSTICK.RADIUS_MIN);
  });
});

describe('portrait field of view', () => {
  it('leaves landscape and square screens untouched', () => {
    expect(aspectCorrectedFov(75, 16 / 9)).toBe(75);
    expect(aspectCorrectedFov(75, 1)).toBe(75);
  });

  it('widens a tall phone, within a cap', () => {
    const phone = aspectCorrectedFov(75, 390 / 844);
    expect(phone).toBeGreaterThan(90);
    expect(phone).toBeLessThanOrEqual(110);
    expect(aspectCorrectedFov(95, 0.2)).toBe(110);
  });

  it('widens more as the screen gets taller', () => {
    expect(aspectCorrectedFov(75, 0.5)).toBeGreaterThan(aspectCorrectedFov(75, 0.75));
  });
});
