/**
 * Orbit Gate — a gate whose opening travels round a circle rather than
 * sliding on one axis, so the player tracks it on both axes at once.
 *
 * Fairness:
 *  - The opening's speed is constant, `radius * |orbitRate|`, and equals the
 *    moving gate's peak slide speed at the same difficulty, which stays below
 *    the slowest player setting at every difficulty, overdrive included.
 *  - The opening is grown by what the crossing window takes off it, exactly as
 *    the moving gate's is, so the player is never asked to be frame-perfect.
 *  - The slab is wider than the cross-section by twice the orbit radius, so
 *    the orbit can never expose a gap at the tunnel wall.
 *  - At the crossing the opening sits on the orbit point facing the target's
 *    own bearing (plus a little jitter). That pulls the orbit centre toward the
 *    middle of the tunnel, so the opening does not wander into the walls.
 */

import { ORBIT } from '../config/ArchetypeConfig';
import { oscillationPeakSpeedFor } from '../config/DifficultyConfig';
import { GENERATION, OBSTACLE } from '../config/GameConfig';
import { lerp } from '../utils/MathUtils';
import type { ObstacleSpawnConfig, ObstacleType, RngLike } from '../types';
import { BaseObstacle } from './Obstacle';
import { COVER_SQUARE, FRAME_OUTER, addSlabWithRectHole, openingLimitInBox } from './shapes';

export class OrbitGate extends BaseObstacle {
  readonly type: ObstacleType = 'ORBIT_GATE';

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    this.setDepthHalf(OBSTACLE.DEPTH_HALF);

    const radius = lerp(ORBIT.RADIUS_START, ORBIT.RADIUS_END, config.difficulty);
    const speed = oscillationPeakSpeedFor(config.difficulty, config.overdrive);
    const rate = speed / radius;
    this.orbitRadius = radius;
    this.orbitRate = rng.chance(0.5) ? rate : -rate;

    // Where on its orbit the opening is when the player arrives.
    const bearing =
      Math.atan2(config.targetY, config.targetX) +
      rng.range(-ORBIT.BEARING_JITTER, ORBIT.BEARING_JITTER);
    this.orbitPhase = bearing - this.orbitRate * config.tCross;

    // The opening's centre with zero orbit offset, solved so it sits on the
    // target at the crossing time.
    const restX = config.targetX - radius * Math.cos(bearing);
    const restY = config.targetY - radius * Math.sin(bearing);

    const half = Math.min(
      Math.max(
        config.openingHalf,
        GENERATION.ABSOLUTE_MIN_OPENING + speed * GENERATION.TIMING_WINDOW,
      ),
      openingLimitInBox(config.targetX, config.targetY),
    );
    const extent = Math.max(COVER_SQUARE + radius * 2, FRAME_OUTER + radius);

    addSlabWithRectHole(
      this.parts,
      restX,
      restY,
      half,
      half,
      extent,
      OBSTACLE.DEPTH_HALF,
      'primary',
      'accent',
    );

    this.openings.push({ cx: restX, cy: restY, hx: half, hy: half, shape: 'rect', spins: false });
    this.plannedHalf = half;
  }
}
