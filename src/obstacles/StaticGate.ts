/**
 * O1 — Static Gate. A slab spanning the cross-section with a rectangular hole.
 * The simplest archetype and the guaranteed-safe fallback shape.
 *
 * The hole is square unless the spawn config gives per-axis half-extents,
 * which only the generator's fallback does, when it must cover a whole exit
 * region rather than a single point.
 */

import { OBSTACLE } from '../config/GameConfig';
import type { ObstacleSpawnConfig, ObstacleType, RngLike } from '../types';
import { BaseObstacle } from './Obstacle';
import { FRAME_OUTER, OPENING_BOUND, addSlabWithRectHole, openingLimitInBox } from './shapes';

export class StaticGate extends BaseObstacle {
  readonly type: ObstacleType = 'STATIC_GATE';

  protected build(config: ObstacleSpawnConfig, _rng: RngLike): void {
    let halfX: number;
    let halfY: number;
    if (config.openingHalfX === undefined && config.openingHalfY === undefined) {
      halfX = Math.min(config.openingHalf, openingLimitInBox(config.targetX, config.targetY));
      halfY = halfX;
    } else {
      halfX = Math.min(
        config.openingHalfX ?? config.openingHalf,
        OPENING_BOUND - Math.abs(config.targetX),
      );
      halfY = Math.min(
        config.openingHalfY ?? config.openingHalf,
        OPENING_BOUND - Math.abs(config.targetY),
      );
    }
    this.setDepthHalf(OBSTACLE.DEPTH_HALF);

    addSlabWithRectHole(
      this.parts,
      config.targetX,
      config.targetY,
      halfX,
      halfY,
      // The slab runs out to the widest tunnel wall; it covers the reachable
      // box with room to spare.
      FRAME_OUTER,
      OBSTACLE.DEPTH_HALF,
      'primary',
      'accent',
    );

    this.openings.push({
      cx: config.targetX,
      cy: config.targetY,
      hx: halfX,
      hy: halfY,
      shape: 'rect',
      spins: false,
    });
    this.plannedHalf = Math.min(halfX, halfY);
  }
}
