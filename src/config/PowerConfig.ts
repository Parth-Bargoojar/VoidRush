/**
 * TURBINE RUSH — power-ups.
 *
 * They hang in the open like energy cells, one at a time, and are caught the
 * same way. None is needed to survive: every obstacle is fair without them.
 */

import { frozen } from './frozen';

export type PowerKind = 'SHIELD' | 'MAGNET' | 'SLOW';

export const POWER_KINDS: readonly PowerKind[] = Object.freeze(['SHIELD', 'MAGNET', 'SLOW']);

export const POWER = frozen({
  /** The first one of a run, always a shield, comes about now. */
  FIRST_SECONDS: 7,
  /** At least this long between a power-up and the energy on either side of it. */
  APART_SECONDS: 1.1,
  /** Flight time from one to the next. */
  GAP_SECONDS_MIN: 13,
  GAP_SECONDS_MAX: 19,
  /** Drawn size. The ring round it is as wide as an energy cell's. */
  SIZE: 1.25,

  /** The magnet: energy comes from this far ahead, wherever it is across the tunnel. */
  MAGNET_SECONDS: 10,
  MAGNET_AHEAD: 26,
  MAGNET_MULTIPLIER: 2,

  /**
   * Slow motion slows the world but not the ship's steering, so it can only
   * make an obstacle easier. Seconds are the player's, not the world's.
   */
  SLOW_SECONDS: 5,
  SLOW_RATE: 0.6,

  /** A shield breaking: a short, deep slow-down to find the way again in… */
  BREAK_SECONDS: 0.8,
  BREAK_RATE: 0.4,
  /**
   * …and up to this many more obstacles smashed, until one is flown through
   * cleanly. Each is only proven to be in reach from the opening before it, so
   * that is when the ship is on a fair course again.
   */
  GRACE_SMASHES: 2,

  /** How quickly the world slows, and how gently it picks up again. */
  RATE_IN_TAU: 0.09,
  RATE_OUT_TAU: 0.3,
});
