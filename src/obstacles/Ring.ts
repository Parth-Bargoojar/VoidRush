/**
 * O3 — Ring. An armoured bulkhead with a true round port through it, anywhere
 * in the cross-section.
 *
 * The wall spans the whole cross-section: a ring that stopped short of the
 * tunnel walls could simply be flown around, which would make the reachability
 * proof meaningless.
 */

import { OBSTACLE } from '../config/GameConfig';
import type { ObstacleSpawnConfig, ObstacleType, RngLike } from '../types';
import { BaseObstacle } from './Obstacle';
import { FRAME_OUTER, addPlateWithRoundHole, openingLimitInBox } from './shapes';

export class Ring extends BaseObstacle {
  readonly type: ObstacleType = 'RING';

  protected build(config: ObstacleSpawnConfig, _rng: RngLike): void {
    const radius = Math.min(config.openingHalf, openingLimitInBox(config.targetX, config.targetY));
    this.setDepthHalf(OBSTACLE.DEPTH_HALF);

    addPlateWithRoundHole(
      this.parts,
      config.targetX,
      config.targetY,
      radius,
      FRAME_OUTER,
      OBSTACLE.DEPTH_HALF,
      false,
      'primary',
    );

    this.openings.push({
      cx: config.targetX,
      cy: config.targetY,
      hx: radius,
      hy: radius,
      shape: 'circle',
      spins: false,
    });
    this.plannedHalf = radius;
  }
}
