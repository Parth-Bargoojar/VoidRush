/**
 * VOIDRUSH — on-screen joystick constants. Distances are CSS pixels unless
 * noted; a CSS pixel is about 1/6 mm on a phone, so 50 px is an 8 mm push.
 *
 * The pipeline these feed, in order:
 *   thumb offset → edge compensation → dead zone → response curve
 *   → axis assist → steering axis in [-1, 1]
 */

import { frozen } from './frozen';

export const JOYSTICK = frozen({
  /** Base radius at size 1, and the thumb travel to full speed at sensitivity 1. */
  RADIUS: 50,
  RADIUS_MIN: 36,
  /** The stick never takes more than this share of the screen's short side. */
  MAX_SHORT_SIDE_FRACTION: 0.2,

  /**
   * Fractions of the travel. A drag starts at exactly zero wherever the thumb
   * lands, so the dead zone only has to swallow tremor. Full speed arrives a
   * little before the rim, where a thumb can hold it comfortably.
   */
  DEAD_ZONE: 0.08,
  OUTER_ZONE: 0.95,

  /** Cubic share of the response curve: finer near centre, same full speed. */
  EXPO: 0.2,
  /**
   * Share of the dominant axis subtracted from the other one, about 5 degrees.
   * A thumb swings in an arc; this keeps a sideways push from leaking height.
   */
  AXIS_ASSIST: 0.09,

  /**
   * DYNAMIC only. The base holds still until the thumb is this many travels
   * from its centre, then trails behind it. The slack past the rim keeps the
   * base planted through ordinary pushes; without any leash, a thumb that has
   * slid far past the rim must come all the way back before it can reverse.
   */
  LEASH: 1.3,

  /**
   * A thumb that lands near a screen edge has little glass left on that side.
   * Travel toward the edge shrinks to fit, but never below this.
   */
  EDGE_TRAVEL_MIN: 18,
  /** Glass a thumb cannot usefully reach at the very edge. */
  EDGE_RESERVE: 4,

  /** Divides the travel needed for full speed. */
  SENSITIVITY_DEFAULT: 1,
  SENSITIVITY_MIN: 0.5,
  SENSITIVITY_MAX: 2,

  SIZE_DEFAULT: 1,
  SIZE_MIN: 0.75,
  SIZE_MAX: 1.35,

  /** In FIXED mode, a touch must start within this many radii of the stick. */
  FIXED_GRAB_RADII: 2.2,
});
