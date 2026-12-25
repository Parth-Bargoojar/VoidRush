/**
 * TURBINE RUSH — energy cells: the currency collected in flight.
 *
 * Cells come one at a time. An ordinary cell hangs in the open between two
 * obstacles, a little off the line the player would fly anyway, so taking it is
 * a choice. A core sits inside an opening, near its edge, and is only in reach
 * of a ship that gives up the safe middle. Neither is needed to survive.
 *
 * A cell is caught when the player flies through the ring drawn round it: the
 * ring is the catch area, no more and no less. That happens at arm's length, a
 * few units before the cell would leave the view, so the catch can be seen.
 */

import { frozen } from './frozen';

export const ENERGY = frozen({
  /** Flight time between one cell and the next, in seconds. */
  GAP_SECONDS_MIN: 2,
  GAP_SECONDS_MAX: 3.6,
  /** The first cell comes no sooner than this. */
  FIRST_SECONDS: 3,

  CELL_VALUE: 2,
  /** The ring round a cell. Inside it across the tunnel, the player has it. */
  CELL_RADIUS: 2.1,
  /** How far a cell sits from the direct line between two openings. */
  CELL_OFFSET_MIN: 2.5,
  CELL_OFFSET_MAX: 4,
  /** Where along the gap between obstacles it may hang. */
  CELL_ALONG_MIN: 0.42,
  CELL_ALONG_MAX: 0.62,
  /**
   * How far along the tunnel the ship touches a cell: from this far in front of
   * the camera to this far behind it. Distances, not times, so a cell is never
   * taken from afar at high speed.
   */
  CATCH_AHEAD: 3.6,
  CATCH_BEHIND: 1.6,
  /** Clear distance kept between a cell and the obstacles around it. */
  CELL_MARGIN: 4,

  /** Chance that a due cell is a core instead, once past the opening seconds. */
  CORE_CHANCE: 0.55,
  CORE_FROM_SECONDS: 8,
  CORE_VALUE: 5,
  CORE_RADIUS: 1.5,
  /** Air between a core's centre and any wall: room for its ring, and the ship. */
  CORE_CLEARANCE: 1.55,
  /** Beyond the catch radius, so the middle of the opening never collects it. */
  CORE_MIN_OFFSET: 1.7,
  CORE_STEP: 0.1,

  /** Fraction of the ship's reach a cell may ask for, on the way in and out. */
  REACH: 0.7,

  /** Every this many cells sets off a surge, which pays extra. */
  CHARGE_CELLS: 5,
  SURGE_VALUE: 5,

  /** Hard ceiling on live cells, matching the renderer's instance buffer. */
  MAX_CELLS: 24,
  /** Drawn sizes. */
  CELL_SIZE: 0.85,
  CORE_SIZE: 1,
});
