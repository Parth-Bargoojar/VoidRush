/**
 * Pendulum — a heavy bob on an arm, swinging across a wide window in a fixed
 * frame. The bob sweeps through both halves of the window; at the crossing it
 * is guaranteed to be on one side, and the other half is the way through. The
 * skill is reading the swing early enough to commit to the right half.
 *
 * Geometry, in window coordinates: `u` runs across the swing, `v` runs from
 * the pivot down into the window. The pivot sits on the window's edge at
 * u = 0. The free half spans u in [c, c + 2h] on the side away from the bob,
 * where `c` is a clearance that the arm and bob provably never cross while the
 * swing angle stays above `minSwing`.
 *
 * Fairness:
 *  - The swing is `A * cos(rate * (t - tCross) + delta)`, with `delta` solved
 *    so the angle stays at or above `minSwing` across the whole crossing
 *    window. Inside that window no part of the pendulum reaches the free half.
 *  - The whole window sits inside the square every other body covers, so the
 *    frame still meets the widest tunnel wall all the way round.
 */

import { PENDULUM } from '../config/ArchetypeConfig';
import { GENERATION, OBSTACLE } from '../config/GameConfig';
import { lerp } from '../utils/MathUtils';
import type { ObstacleSpawnConfig, ObstacleType, Opening, RngLike } from '../types';
import { CompoundObstacle } from './CompoundObstacle';
import { FRAME_OUTER, addBeam, addBox, addRing, addSlabWithRectHole } from './shapes';

const FRAME = 0;
const SWING = 1;

/** Clear gap between the pivot line and the free half. */
const CLEARANCE = PENDULUM.ARM_HALF * Math.SQRT2 + PENDULUM.CLEARANCE;

interface Layout {
  /** The axis the pendulum swings across. */
  swingAxis: 'x' | 'y';
  /** Free half-width. */
  half: number;
  /** Arm length, pivot to bob centre. */
  arm: number;
  /** Window depth from the pivot along v. */
  depth: number;
}

/** Arm length that lets the bob reach the middle of the free half at full swing. */
function armFor(half: number): number {
  return Math.max(PENDULUM.MIN_ARM, (CLEARANCE + half) / Math.sin(PENDULUM.MAX_SWING));
}

function depthFor(half: number): number {
  return armFor(half) + PENDULUM.BOB_HALF + PENDULUM.BOB_ROOM;
}

/**
 * Largest free half-width whose window fits the limit across the swing axis,
 * for a target `tu` from the centre on that axis. The window spans the pivot
 * plus or minus (c + 2h), with the pivot c + h inward of the target, and that
 * footprint grows strictly with h, so the bound is the root of a linear piece.
 */
function maxHalfAcross(tu: number): number {
  const limit = PENDULUM.WINDOW_LIMIT;
  const target = Math.abs(tu);
  const knee = target - CLEARANCE;
  if (knee > 0 && target + knee >= limit) return limit - target;
  return (limit - 2 * CLEARANCE + target) / 3;
}

/** Largest free half-width whose window fits the limit along the hang axis. */
function maxHalfAlong(tv: number): number {
  const room = 2 * (PENDULUM.WINDOW_LIMIT - Math.abs(tv)) - PENDULUM.BOB_HALF - PENDULUM.BOB_ROOM;
  if (room < PENDULUM.MIN_ARM) return -Infinity;
  return room * Math.sin(PENDULUM.MAX_SWING) - CLEARANCE;
}

/**
 * Smallest swing angle at which neither arm nor bob reaches past -c + margin
 * toward the free half. The bob, a disc of radius `b` at distance `L`, is
 * bounded by its box: its
 * extent toward the free side is (L - b) sin a - b cos a.
 */
function minimumSwing(arm: number): number {
  const b = PENDULUM.BOB_HALF;
  const reach = CLEARANCE - PENDULUM.SWING_MARGIN;
  const radius = Math.hypot(arm - b, b);
  const phi = Math.atan2(b, arm - b);
  return Math.max(0, phi - Math.asin(Math.min(1, reach / radius)));
}

export class Pendulum extends CompoundObstacle {
  readonly type: ObstacleType = 'PENDULUM';

  /** False when no layout fitted; the pendulum then declares no openings and is rejected. */
  fitted = false;
  /** Centre of the free half at the crossing, and of its mirror image. */
  freeX = 0;
  freeY = 0;
  mirrorX = 0;
  mirrorY = 0;
  /** World-axis half-extents of either free half. */
  freeHalfX = 0;
  freeHalfY = 0;
  /** How far the bob has swung away from the crossing's free side is `swingSign * (theta - theta0)`. */
  swingSign = 0;
  minSwing = 0;

  constructor() {
    super(2);
  }

  override reset(): void {
    super.reset();
    this.fitted = false;
    this.freeX = 0;
    this.freeY = 0;
    this.mirrorX = 0;
    this.mirrorY = 0;
    this.freeHalfX = 0;
    this.freeHalfY = 0;
    this.swingSign = 0;
    this.minSwing = 0;
  }

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    const depthHalf = OBSTACLE.DEPTH_HALF;
    this.setDepthHalf(depthHalf * PENDULUM.DEPTH_FACTOR);

    const tx = config.targetX;
    const ty = config.targetY;
    const wanted = Math.min(
      Math.max(config.openingHalf, PENDULUM.MIN_FREE_HALF),
      PENDULUM.MAX_FREE_HALF,
    );
    const firstAxis: 'x' | 'y' = rng.chance(0.5) ? 'x' : 'y';
    const hangSign = rng.chance(0.5) ? 1 : -1;
    const deltaUnit = rng.range(-1, 1);

    let layout: Layout | null = null;
    for (const swingAxis of [firstAxis, firstAxis === 'x' ? 'y' : 'x'] as const) {
      const tu = swingAxis === 'x' ? tx : ty;
      const tv = swingAxis === 'x' ? ty : tx;
      const half = Math.min(wanted, maxHalfAcross(tu), maxHalfAlong(tv));
      if (half >= PENDULUM.MIN_FREE_HALF) {
        layout = { swingAxis, half, arm: armFor(half), depth: depthFor(half) };
        break;
      }
    }

    const frame = this.bodies[FRAME]!;
    if (!layout) {
      // Nowhere for the window to fit: a plain wall with no declared way
      // through, which the validator rejects.
      addSlabWithRectHole(frame.parts, tx, ty, 0.5, 0.5, FRAME_OUTER, depthHalf, 'primary');
      return;
    }

    const { swingAxis, half, arm, depth } = layout;
    const tu = swingAxis === 'x' ? tx : ty;
    const tv = swingAxis === 'x' ? ty : tx;
    // The free half lies toward the outside of the tunnel, so the pivot sits
    // nearer the middle.
    const freeSign = tu >= 0 ? 1 : -1;
    const pivotU = tu - freeSign * (CLEARANCE + half);
    const pivotV = tv - hangSign * (depth / 2);

    // The swing must stay on the bob side across the crossing window.
    const amplitude = PENDULUM.MAX_SWING;
    const minSwing = minimumSwing(arm);
    const rate = (Math.PI * 2) / lerp(PENDULUM.PERIOD_START, PENDULUM.PERIOD_END, config.difficulty);
    const slack = Math.acos(Math.min(1, minSwing / amplitude)) - rate * GENERATION.TIMING_WINDOW;
    if (slack <= 0) {
      addSlabWithRectHole(frame.parts, tx, ty, 0.5, 0.5, FRAME_OUTER, depthHalf, 'primary');
      return;
    }
    const delta = deltaUnit * slack * PENDULUM.PHASE_USE;

    // Map window coordinates to world axes.
    const toX = (u: number, v: number): number => (swingAxis === 'x' ? u : v);
    const toY = (u: number, v: number): number => (swingAxis === 'x' ? v : u);

    // Frame: a slab with the window cut out, plus a housing for the pivot.
    const windowHalfU = CLEARANCE + 2 * half;
    const windowHalfV = depth / 2;
    addSlabWithRectHole(
      frame.parts,
      toX(pivotU, tv),
      toY(pivotU, tv),
      swingAxis === 'x' ? windowHalfU : windowHalfV,
      swingAxis === 'x' ? windowHalfV : windowHalfU,
      FRAME_OUTER,
      depthHalf,
      'primary',
    );
    const hub = PENDULUM.HUB_HALF;
    addBox(
      frame.parts,
      toX(pivotU, pivotV - hangSign * hub),
      toY(pivotU, pivotV - hangSign * hub),
      0,
      hub,
      hub,
      depthHalf * PENDULUM.DEPTH_FACTOR,
      false,
      'secondary',
    );

    // Swing body: built hanging along local -y from its origin, the pivot, then
    // turned to the hang direction by theta0.
    const swing = this.bodies[SWING]!;
    const hangX = toX(0, hangSign);
    const hangY = toY(0, hangSign);
    // hang(theta) = (sin theta, -cos theta), so theta0 = atan2(hangX, -hangY).
    const theta0 = Math.atan2(hangX, -hangY);
    // A positive swing moves the bob along (cos theta0, sin theta0).
    const normalX = Math.cos(theta0);
    const normalY = Math.sin(theta0);
    // The bob must be away from the free side at the crossing.
    const swingSign = -Math.sign(normalX * toX(freeSign, 0) + normalY * toY(freeSign, 0));

    swing.anchorX = toX(pivotU, pivotV);
    swing.anchorY = toY(pivotU, pivotV);
    swing.spinPhase = theta0;
    swing.swingAmplitude = swingSign * amplitude;
    swing.swingRate = rate;
    swing.swingPhase = delta - rate * config.tCross;

    const swingDepth = depthHalf * PENDULUM.DEPTH_FACTOR;
    const bob = PENDULUM.BOB_HALF;
    // One straight arm hanging along local -y, with a glowing spine, and a
    // round bob that fits inside the box the swing was solved for.
    const hang = -Math.PI / 2;
    addBeam(swing.parts, 0, 0, hang, 0, arm - bob * 0.8, PENDULUM.ARM_HALF, swingDepth, true, 'primary');
    addBeam(swing.parts, 0, 0, hang, 0.8, arm - bob - 0.5, 0.14, swingDepth * 1.05, true, 'accent');
    addRing(swing.parts, 0, -arm, 0, 0, bob * 0.5, swingDepth * 1.12, true, 'secondary');
    addRing(swing.parts, 0, -arm, 0, bob * 0.5, bob * 0.72, swingDepth * 1.16, true, 'accent');
    addRing(swing.parts, 0, -arm, 0, bob * 0.72, bob, swingDepth * 1.08, true, 'hazard');

    const mirrorU = pivotU - freeSign * (CLEARANCE + half);
    this.fitted = true;
    this.freeX = tx;
    this.freeY = ty;
    this.mirrorX = toX(mirrorU, tv);
    this.mirrorY = toY(mirrorU, tv);
    this.freeHalfX = swingAxis === 'x' ? half : windowHalfV;
    this.freeHalfY = swingAxis === 'x' ? windowHalfV : half;
    this.swingSign = swingSign;
    this.minSwing = minSwing;
    this.plannedHalf = half;
  }

  /**
   * The half of the window the pendulum is provably clear of at time `t`: the
   * side away from the bob, while the swing is at least `minSwing`. Near the
   * bottom of the swing neither half is proven clear and none is reported.
   */
  override getOpenings(t: number): Opening[] {
    if (!this.fitted) return [];
    const swing = this.bodies[SWING]!;
    const offset = swing.swingAmplitude * Math.cos(swing.swingRate * t + swing.swingPhase);
    // Positive: the bob is on the side it occupies at the crossing.
    const awayFromFree = offset * this.swingSign;
    if (Math.abs(awayFromFree) < this.minSwing) return [];
    const crossingSide = awayFromFree > 0;
    return [
      {
        cx: crossingSide ? this.freeX : this.mirrorX,
        cy: crossingSide ? this.freeY : this.mirrorY,
        hx: this.freeHalfX,
        hy: this.freeHalfY,
        shape: 'rect',
      },
    ];
  }
}
