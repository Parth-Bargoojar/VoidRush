/**
 * Feint Gate — two holes that look alike. Well before the player arrives a
 * shutter slides over one of them, the decoy, and only the real hole is left.
 * The skill is not committing too early.
 *
 * Fairness:
 *  - Only the real hole is ever proved; the decoy is never part of the plan.
 *  - The shutter finishes closing `lead` seconds before the crossing, where
 *    `lead` covers a reaction time, the acceleration charge the validator uses
 *    everywhere, and the hole-to-hole distance at the slowest player setting
 *    derated by the usual safety factor. A player sitting in the decoy when it
 *    shuts can always still reach the real hole.
 *  - The closed shutter stops more than a lip's width short of the real hole,
 *    so it never narrows the proven opening.
 */

import { FEINT, SLOWEST_LATERAL_SPEED } from '../config/ArchetypeConfig';
import { GENERATION, MOVEMENT, OBSTACLE } from '../config/GameConfig';
import type { ObstacleSpawnConfig, ObstacleType, Opening, PartRole, RngLike } from '../types';
import { CompoundObstacle } from './CompoundObstacle';
import {
  FRAME_OUTER,
  OPENING_BOUND,
  addBox,
  addSlabWithRectHole,
  addSlabWithTwinHoles,
  openingLimitInBox,
} from './shapes';

const SLAB = 0;
const SHUTTER = 1;

/** Candidate directions from the real hole to the decoy, as (axis, sign) pairs. */
const DIRECTIONS: ReadonlyArray<readonly ['x' | 'y', 1 | -1]> = Object.freeze([
  ['x', 1],
  ['y', 1],
  ['x', -1],
  ['y', -1],
] as const);

/** Width of the emissive strip on the shutter's leading edge. */
const SHUTTER_EDGE = 0.5;

/**
 * The largest decoy half-extent that keeps the decoy inside the opening bound,
 * for a decoy whose near edge sits at `inner` and which extends in `sign`.
 */
function decoyHalfLimit(inner: number, sign: number): number {
  return sign * inner >= 0
    ? (OPENING_BOUND - Math.abs(inner)) / 2
    : (OPENING_BOUND + Math.abs(inner)) / 2;
}

/** Seconds a player in the decoy needs to reach the real hole, conservatively. */
export function feintLead(separation: number): number {
  return (
    FEINT.REACTION_SECONDS +
    GENERATION.REACH_TAU_CHARGE * MOVEMENT.TAU +
    separation / (SLOWEST_LATERAL_SPEED * GENERATION.REACH_SAFETY)
  );
}

export class FeintGate extends CompoundObstacle {
  readonly type: ObstacleType = 'FEINT_GATE';

  /** False when no decoy fitted; the gate then declares no openings and is rejected. */
  hasDecoy = false;
  realX = 0;
  realY = 0;
  realHalf = 0;
  decoyX = 0;
  decoyY = 0;
  decoyHalf = 0;
  /** The shutter starts moving here and has closed the decoy by `closeEnd`. */
  closeStart = 0;
  closeEnd = 0;

  constructor() {
    super(2);
  }

  override reset(): void {
    super.reset();
    this.hasDecoy = false;
    this.realX = 0;
    this.realY = 0;
    this.realHalf = 0;
    this.decoyX = 0;
    this.decoyY = 0;
    this.decoyHalf = 0;
    this.closeStart = 0;
    this.closeEnd = 0;
  }

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    const depthHalf = OBSTACLE.DEPTH_HALF;
    this.setDepthHalf(depthHalf * FEINT.DEPTH_FACTOR);

    const tx = config.targetX;
    const ty = config.targetY;
    const realHalf = Math.min(config.openingHalf, openingLimitInBox(tx, ty));
    this.realX = tx;
    this.realY = ty;
    this.realHalf = realHalf;

    // The roomiest side for the decoy, scanned from a random start so ties vary.
    let bestHalf = 0;
    let bestAxis: 'x' | 'y' = 'x';
    let bestSign = 1;
    const start = rng.int(0, DIRECTIONS.length);
    for (let i = 0; i < DIRECTIONS.length; i += 1) {
      const [axis, sign] = DIRECTIONS[(start + i) % DIRECTIONS.length]!;
      const centre = axis === 'x' ? tx : ty;
      const inner = centre + sign * (realHalf + FEINT.WALL);
      const half = Math.min(realHalf, decoyHalfLimit(inner, sign));
      if (half > bestHalf + 1e-9) {
        bestHalf = half;
        bestAxis = axis;
        bestSign = sign;
      }
    }

    const slab = this.bodies[SLAB]!;
    if (bestHalf < FEINT.DECOY_MIN_HALF) {
      // No room for a convincing decoy: no declared way through, so the
      // validator rejects it and the generator picks something else.
      addSlabWithRectHole(slab.parts, tx, ty, realHalf, realHalf, FRAME_OUTER, depthHalf, 'primary');
      return;
    }

    const decoyHalf = bestHalf;
    const separation = realHalf + FEINT.WALL + decoyHalf;
    const decoyX = bestAxis === 'x' ? tx + bestSign * separation : tx;
    const decoyY = bestAxis === 'y' ? ty + bestSign * separation : ty;
    this.hasDecoy = true;
    this.decoyX = decoyX;
    this.decoyY = decoyY;
    this.decoyHalf = decoyHalf;

    this.closeEnd = config.tCross - feintLead(separation);
    this.closeStart = this.closeEnd - FEINT.CLOSE_SECONDS;

    addSlabWithTwinHoles(
      slab.parts,
      bestAxis,
      bestAxis === 'x' ? ty : tx,
      { c: bestAxis === 'x' ? tx : ty, half: realHalf, lip: 'accent' },
      { c: bestAxis === 'x' ? decoyX : decoyY, half: decoyHalf, lip: 'accent' },
      FRAME_OUTER,
      depthHalf,
      'primary',
    );

    // The shutter parks beside the decoy, on the side away from the real hole,
    // then slides across it.
    const shutterHalf = decoyHalf + FEINT.SHUTTER_OVERLAP;
    const travel = shutterHalf * 2;
    const shutterDepth = depthHalf * FEINT.DEPTH_FACTOR;
    const shutter = this.bodies[SHUTTER]!;
    shutter.slideX = bestAxis === 'x' ? -bestSign * travel : 0;
    shutter.slideY = bestAxis === 'y' ? -bestSign * travel : 0;
    shutter.slideStart = this.closeStart;
    shutter.slideDuration = FEINT.CLOSE_SECONDS;

    // In (travel axis u, other axis v): parked centre and its leading edge.
    const parkedU = (bestAxis === 'x' ? decoyX : decoyY) + bestSign * travel;
    const acrossV = bestAxis === 'x' ? decoyY : decoyX;
    const leading = parkedU - bestSign * shutterHalf;
    const trailing = parkedU + bestSign * shutterHalf;
    const stripEnd = leading + bestSign * SHUTTER_EDGE;
    const box = (u0: number, u1: number, role: PartRole): void => {
      const uc = (u0 + u1) / 2;
      const hu = Math.abs(u1 - u0) / 2;
      if (bestAxis === 'x') addBox(shutter.parts, uc, acrossV, 0, hu, shutterHalf, shutterDepth, false, role);
      else addBox(shutter.parts, acrossV, uc, 0, shutterHalf, hu, shutterDepth, false, role);
    };
    box(leading, stripEnd, 'accent');
    box(stripEnd, trailing, 'hazard');

    this.plannedHalf = realHalf;
  }

  /** The real hole always; the decoy only until its shutter starts to move. */
  override getOpenings(t: number): Opening[] {
    if (!this.hasDecoy) return [];
    const openings: Opening[] = [
      { cx: this.realX, cy: this.realY, hx: this.realHalf, hy: this.realHalf, shape: 'rect' },
    ];
    if (t < this.closeStart) {
      openings.push({
        cx: this.decoyX,
        cy: this.decoyY,
        hx: this.decoyHalf,
        hy: this.decoyHalf,
        shape: 'rect',
      });
    }
    return openings;
  }
}
