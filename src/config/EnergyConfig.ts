/**
 * TURBINE RUSH — energy cells: the currency collected in flight.
 *
 * Two kinds. Trails of small cells mark the way to the next opening, and a
 * single large cell sometimes sits close to an opening's edge, where taking it
 * is a near miss. Neither is ever needed to survive.
 */

import { frozen } from './frozen';

export const ENERGY = frozen({
  /** Lateral distance within which passing a cell collects it. */
  COLLECT_RADIUS: 1.8,

  /** Chance that the flight to an obstacle is marked with a trail. */
  TRAIL_CHANCE: 0.45,
  TRAIL_MIN: 3,
  TRAIL_MAX: 5,
  TRAIL_VALUE: 1,
  /** Clear distance kept between a trail and the obstacles at its ends. */
  TRAIL_MARGIN: 4,
  /** Gaps shorter than this stay empty. */
  TRAIL_MIN_LENGTH: 10,

  /** Chance that an obstacle holds a risky cell, once past the opening seconds. */
  RISK_CHANCE: 0.22,
  RISK_VALUE: 5,
  RISK_FROM_SECONDS: 8,
  /** Air left between the ship's hull and the obstacle when lined up on the cell. */
  RISK_CLEARANCE: 0.55,
  /** Closer to the opening's centre than this is not a risk worth paying for. */
  RISK_MIN_OFFSET: 1.2,
  RISK_STEP: 0.1,
  /** Fraction of the ship's reach a risky cell may ask for. */
  RISK_REACH: 0.75,

  /** Cells down the middle of a serpent tube. */
  TUBE_CELLS: 5,

  /** Hard ceiling on live cells, matching the renderer's instance buffer. */
  MAX_CELLS: 96,
  /** Drawn sizes. */
  SIZE: 0.42,
  RISK_SIZE: 0.72,
  /** Cells collected within this long of each other raise the pitch. */
  CHAIN_SECONDS: 0.9,
  CHAIN_MAX: 8,
});
