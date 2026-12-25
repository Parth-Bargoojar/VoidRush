/**
 * VOIDRUSH — physical controller (Gamepad API) tuning.
 *
 * Button indices follow the W3C "standard" gamepad layout, which Chrome, Edge,
 * Firefox and Safari report for Xbox, PlayStation, Switch Pro and most modern
 * XInput pads. The layout is positional, so "south" is A on Xbox, Cross on
 * PlayStation and B on Nintendo: the bottom face button always confirms.
 *
 *   Left stick / D-pad   steer (in a run) · move focus (in menus)
 *   South  (A / ✕)       select
 *   East   (B / ○)       back · close
 *   Start  (Menu / ☰)    pause · resume
 *   LB / RB              previous / next Settings tab
 */

import { frozen } from './frozen';

export const GAMEPAD = frozen({
  /**
   * Radial inner dead zone of the steering stick. Worn sticks rest a little
   * off centre; anything inside this radius reads as zero so the ship holds a
   * steady line. Outside it the magnitude is rescaled from zero, so there is
   * no jump at the edge.
   */
  STICK_DEAD_ZONE: 0.18,
  /** Radius treated as full deflection. Round gates rarely report a full 1.0. */
  STICK_OUTER_ZONE: 0.95,

  /** Stick deflection that counts as a menu direction press. */
  NAV_PRESS: 0.55,
  /** Deflection below which a held menu direction is released (hysteresis). */
  NAV_RELEASE: 0.35,
  /** Holding a direction repeats it after this long… */
  NAV_REPEAT_DELAY_MS: 400,
  /** …and then this often. */
  NAV_REPEAT_INTERVAL_MS: 110,

  /** An analog button (or trigger) counts as pressed past this value. */
  BUTTON_THRESHOLD: 0.5,

  /** Standard-mapping button indices. */
  BUTTON: frozen({
    SOUTH: 0,
    EAST: 1,
    WEST: 2,
    NORTH: 3,
    LB: 4,
    RB: 5,
    LT: 6,
    RT: 7,
    SELECT: 8,
    START: 9,
    L3: 10,
    R3: 11,
    DPAD_UP: 12,
    DPAD_DOWN: 13,
    DPAD_LEFT: 14,
    DPAD_RIGHT: 15,
    HOME: 16,
  }),

  /**
   * Controllers without the standard mapping (common for generic DirectInput
   * pads in Chrome on Windows) often report the D-pad as one "hat" axis at this
   * index, with eight positions spread over [-1, 1] and a neutral value > 1.
   */
  HAT_AXIS: 9,

  /** Rumble on gamepads that support it: duration in ms, motor magnitudes in [0, 1]. */
  RUMBLE_NEAR_MISS: frozen({ duration: 60, strong: 0, weak: 0.45 }),
  RUMBLE_ENERGY: frozen({ duration: 70, strong: 0.15, weak: 0.35 }),
  RUMBLE_POWER: frozen({ duration: 160, strong: 0.35, weak: 0.6 }),
  RUMBLE_SURGE: frozen({ duration: 220, strong: 0.5, weak: 0.7 }),
  RUMBLE_COLLISION: frozen({ duration: 320, strong: 1, weak: 0.8 }),
});
