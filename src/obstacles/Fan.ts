/**
 * O5 — Fan. A turbine of three to six straight blades turning about the tunnel
 * axis behind a fixed housing, at a rate that scales with difficulty.
 *
 * The passable region is the sector between two blades. Because that sector
 * sweeps as the body turns, the generator never asks "where is the gap now?"
 * but "where will the gap be when the player arrives?" — the spin phase is
 * solved backwards from the crossing time so the sector lands on the target.
 */

import { rotationSpeedFor } from '../config/DifficultyConfig';
import { GENERATION, OBSTACLE } from '../config/GameConfig';
import type { ObstacleSpawnConfig, ObstacleType, RngLike } from '../types';
import { BaseObstacle } from './Obstacle';
import {
  COVER_DISC,
  OPENING_BOUND,
  addArms,
  addHousing,
  addHub,
  openingLimitInBox,
  radiusForSectorOpening,
  sectorOpeningRadius,
} from './shapes';

export class Fan extends BaseObstacle {
  readonly type: ObstacleType = 'FAN';

  /** More blades as the run gets harder, within the archetype's 3-6 range. */
  private bladeCount(config: ObstacleSpawnConfig, rng: RngLike): number {
    const span = OBSTACLE.FAN_BLADES_MAX - OBSTACLE.FAN_BLADES_MIN;
    const low = OBSTACLE.FAN_BLADES_MIN;
    const high = Math.min(OBSTACLE.FAN_BLADES_MAX, low + Math.round(config.difficulty * span) + 1);
    return rng.int(low, high + 1);
  }

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    this.setDepthHalf(OBSTACLE.DEPTH_HALF);

    const armHalf = OBSTACLE.ARM_HALF_THICKNESS;
    const angle = Math.atan2(config.targetY, config.targetX);
    const minOpen = GENERATION.ABSOLUTE_MIN_OPENING;

    const preferred = this.bladeCount(config, rng);
    const rate = rotationSpeedFor(config.difficulty, config.overdrive) * OBSTACLE.FAN_SPIN_FACTOR;
    const spin = rng.chance(0.5) ? rate : -rate;
    // A sector at radius r sweeps r*omega; across the crossing window that eats
    // r*omega*W off the usable opening, which is why radius cannot simply grow.
    const shrinkRate = rate * GENERATION.TIMING_WINDOW;

    // How far out the opening centre may sit before the (already shrunk)
    // opening would spill outside the clamp box.
    const bearing = Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
    const maxRadius = (OPENING_BOUND - minOpen) / (bearing + shrinkRate);

    // Tighter sectors need a larger radius to admit the same circle. Drop
    // blades until the geometry fits inside the box.
    const radiusNeededFor = (n: number): number => {
      const denom = Math.sin(Math.PI / n) - shrinkRate;
      return denom > 0 ? (minOpen + armHalf) / denom : Number.POSITIVE_INFINITY;
    };
    let count = preferred;
    while (count > OBSTACLE.FAN_BLADES_MIN && radiusNeededFor(count) > maxRadius) {
      count -= 1;
    }
    const sectorHalfAngle = Math.PI / count;
    const minRadius = Math.min(radiusNeededFor(count), maxRadius);

    // Sectors widen with radius but the clamp box closes in, so the best
    // opening sits where those two limits meet. Never aim past that point.
    const sweetRadius =
      (OPENING_BOUND + armHalf) /
      Math.max(Math.sin(sectorHalfAngle) - shrinkRate + bearing, 1e-3);
    const wanted = Math.max(config.openingHalf, minOpen);
    const idealRadius = Math.min(
      radiusForSectorOpening(wanted, sectorHalfAngle, armHalf),
      sweetRadius,
    );
    const requested = Math.hypot(config.targetX, config.targetY);
    let radius = Math.max(requested, Math.min(idealRadius, maxRadius));
    radius = Math.min(Math.max(radius, minRadius), Math.max(minRadius, maxRadius));

    const cx = Math.cos(angle) * radius;
    const cy = Math.sin(angle) * radius;
    const half = Math.min(
      Math.max(wanted, minOpen + radius * shrinkRate),
      sectorOpeningRadius(radius, sectorHalfAngle, armHalf),
      openingLimitInBox(cx, cy),
    );

    addArms(this.parts, count, OBSTACLE.HUB_RADIUS, COVER_DISC, armHalf, OBSTACLE.DEPTH_HALF);
    addHub(this.parts, OBSTACLE.HUB_RADIUS, OBSTACLE.DEPTH_HALF);
    addHousing(this.parts, OBSTACLE.DEPTH_HALF);

    // Blades start at local angle 0, so sector centres sit one half-sector on.
    // Solve the phase so a sector centre reaches `angle` exactly at t = tCross.
    this.spinRate = spin;
    this.spinPhase = angle - sectorHalfAngle - this.spinRate * config.tCross;

    this.openings.push({
      cx: Math.cos(sectorHalfAngle) * radius,
      cy: Math.sin(sectorHalfAngle) * radius,
      hx: half,
      hy: half,
      shape: 'circle',
      spins: true,
    });
    this.plannedX = cx;
    this.plannedY = cy;
    this.plannedHalf = half;
  }
}
