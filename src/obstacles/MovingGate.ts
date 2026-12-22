/**
 * O6 — Moving Gate. A gate that slides on X or Y behind a fixed round housing.
 *
 * The slab is built wider than the cross-section by twice the amplitude, so
 * that sliding it can never expose a gap at the tunnel wall — the classic way
 * a moving obstacle accidentally becomes trivial.
 */

import { DIFFICULTY, oscillationPeakSpeedFor } from '../config/DifficultyConfig';
import { GENERATION, OBSTACLE } from '../config/GameConfig';
import { lerp } from '../utils/MathUtils';
import type { ObstacleSpawnConfig, ObstacleType, Opening, RngLike } from '../types';
import { CompoundObstacle } from './CompoundObstacle';
import {
  COVER_SQUARE,
  FRAME_OUTER,
  addHousing,
  addSlabWithRectHole,
  openingLimitInBox,
} from './shapes';

const HOUSING = 0;
const SLAB = 1;

export class MovingGate extends CompoundObstacle {
  readonly type: ObstacleType = 'MOVING_GATE';

  constructor() {
    super(2);
  }

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    this.setDepthHalf(OBSTACLE.DEPTH_HALF);

    const amplitude = lerp(
      DIFFICULTY.OSCILLATION_AMPLITUDE_START,
      DIFFICULTY.OSCILLATION_AMPLITUDE_END,
      config.difficulty,
    );
    // Frequency follows from the peak speed the opening is allowed to travel at.
    const peakSpeed = oscillationPeakSpeedFor(config.difficulty, config.overdrive);
    const frequency = peakSpeed / (Math.PI * 2 * amplitude);

    addHousing(this.bodies[HOUSING]!.parts, OBSTACLE.DEPTH_HALF);

    const slab = this.bodies[SLAB]!;
    const horizontal = rng.chance(0.5);
    slab.oscAxisX = horizontal ? 1 : 0;
    slab.oscAxisY = horizontal ? 0 : 1;
    slab.oscAmplitude = amplitude;
    slab.oscFrequency = frequency;
    slab.oscPhase = rng.range(0, Math.PI * 2);

    // Solve the rest position so the opening sits on the target at crossing time.
    const offsetAtCross =
      amplitude * Math.sin(Math.PI * 2 * frequency * config.tCross + slab.oscPhase);
    const restX = config.targetX - slab.oscAxisX * offsetAtCross;
    const restY = config.targetY - slab.oscAxisY * offsetAtCross;

    // Grow the opening by what the crossing window will take off it, so the
    // player never has to be frame-perfect on a sliding gate.
    const half = Math.min(
      Math.max(
        config.openingHalf,
        GENERATION.ABSOLUTE_MIN_OPENING + peakSpeed * GENERATION.TIMING_WINDOW,
      ),
      openingLimitInBox(config.targetX, config.targetY),
    );
    // Wide enough that sliding never exposes the reachable box, and that the
    // slab still meets the widest tunnel wall at either end of its travel.
    const extent = Math.max(COVER_SQUARE + amplitude * 2, FRAME_OUTER + amplitude);

    addSlabWithRectHole(
      slab.parts,
      restX,
      restY,
      half,
      half,
      extent,
      OBSTACLE.DEPTH_HALF,
      'primary',
    );

    slab.openings.push({
      cx: restX,
      cy: restY,
      hx: half,
      hy: half,
      shape: 'rect',
      spins: false,
    });
    this.plannedHalf = half;
  }

  /** The way through belongs to the sliding slab. */
  override getOpenings(t: number): Opening[] {
    return this.bodies[SLAB]!.getOpenings(t);
  }
}
