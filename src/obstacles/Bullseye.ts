/**
 * O4 — Bullseye. A solid core hung on three struts inside a round port. The
 * middle of the tunnel is the one place not to be: the player threads the band
 * around the core, between two struts.
 */

import { OBSTACLE } from '../config/GameConfig';
import type { ObstacleSpawnConfig, ObstacleType, RngLike } from '../types';
import { BaseObstacle } from './Obstacle';
import {
  FRAME_OUTER,
  LIP,
  TRIM,
  addBeam,
  addPlateWithRoundHole,
  addRing,
  openingLimitInBox,
} from './shapes';

const STRUTS = 3;
/** Width of the hazard band round the core. */
const CORE_BAND = 0.8;

export class Bullseye extends BaseObstacle {
  readonly type: ObstacleType = 'BULLSEYE';

  protected build(config: ObstacleSpawnConfig, _rng: RngLike): void {
    this.setDepthHalf(OBSTACLE.DEPTH_HALF);

    const angle = Math.atan2(config.targetY, config.targetX);
    let half = config.openingHalf;
    // The band must clear the solid core, so the opening sits at a minimum radius.
    let radius = Math.max(Math.hypot(config.targetX, config.targetY), half + OBSTACLE.BULLSEYE_CORE);

    let cx = Math.cos(angle) * radius;
    let cy = Math.sin(angle) * radius;
    half = Math.min(half, openingLimitInBox(cx, cy));

    // Re-seat the radius once the opening has been trimmed to fit the box.
    radius = Math.max(radius, half + OBSTACLE.BULLSEYE_CORE);
    cx = Math.cos(angle) * radius;
    cy = Math.sin(angle) * radius;
    half = Math.min(half, openingLimitInBox(cx, cy));

    const inner = radius - half;
    const outer = radius + half;

    const depth = OBSTACLE.DEPTH_HALF;
    addPlateWithRoundHole(this.parts, 0, 0, outer, FRAME_OUTER, depth, false, 'primary', 9, angle);

    // Struts sit a sixth of a turn either side of the opening and opposite it.
    // The band's radius is at least its half-width plus the core, so at that
    // angle they always stand clear of the declared opening.
    for (let i = 0; i < STRUTS; i += 1) {
      const strut = angle + Math.PI / STRUTS + (i * Math.PI * 2) / STRUTS;
      addBeam(
        this.parts,
        0,
        0,
        strut,
        inner - LIP,
        outer + LIP,
        OBSTACLE.BULLSEYE_STRUT_HALF,
        depth,
        false,
        'secondary',
      );
    }

    const plate = Math.max(inner - LIP - CORE_BAND, 0);
    addRing(this.parts, 0, 0, 0, 0, plate, depth, false, 'primary');
    addRing(this.parts, 0, 0, 0, plate, inner - LIP, depth * TRIM.BAND, false, 'hazard');
    addRing(this.parts, 0, 0, 0, inner - LIP, inner, depth * TRIM.LIP, false, 'accent');
    addRing(this.parts, 0, 0, 0, 0, plate * 0.45, depth * TRIM.BRACKET, false, 'secondary');

    this.openings.push({ cx, cy, hx: half, hy: half, shape: 'circle', spins: false });
    this.plannedX = cx;
    this.plannedY = cy;
    this.plannedHalf = half;
  }
}
