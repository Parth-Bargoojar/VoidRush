/**
 * Split Gate — a safe hole and, beside it behind a solid wall, a narrow thread
 * slot. Flying the slot pays a bonus; flying the safe hole is always enough.
 *
 * Fairness:
 *  - Only the safe hole is ever proved. The slot is declared as a second
 *    opening but is narrower than any opening the validator accepts, so it can
 *    never be what a run depends on.
 *  - Because the player may leave through either hole, the exit is a region
 *    spanning both, not a point. The next obstacle is proved from every point
 *    of that region (see `ReachabilityRequest.prevSlackX`).
 *  - The slot is only placed where the generator's safe fallback can cover the
 *    whole region inside the opening bound, so even the fallback after a split
 *    gate is provable.
 */

import {
  LARGEST_REQUIRED_OPENING,
  SPLIT,
  SPLIT_THREAD_HALF,
} from '../config/ArchetypeConfig';
import { OBSTACLE } from '../config/GameConfig';
import type { ObstacleSpawnConfig, ObstacleType, Opening, RngLike } from '../types';
import { BaseObstacle, type ExitRegion } from './Obstacle';
import {
  FRAME_OUTER,
  OPENING_BOUND,
  addSlabWithRectHole,
  addSlabWithTwinHoles,
  openingLimitInBox,
} from './shapes';

/** Candidate directions for the slot, as (axis, sign) pairs. */
const DIRECTIONS: ReadonlyArray<readonly ['x' | 'y', 1 | -1]> = Object.freeze([
  ['x', 1],
  ['y', 1],
  ['x', -1],
  ['y', -1],
] as const);

export class SplitGate extends BaseObstacle {
  readonly type: ObstacleType = 'SPLIT_GATE';

  /** False when no slot fitted; the gate then declares no openings and is rejected. */
  hasThread = false;
  safeX = 0;
  safeY = 0;
  threadX = 0;
  threadY = 0;

  override reset(): void {
    super.reset();
    this.hasThread = false;
    this.safeX = 0;
    this.safeY = 0;
    this.threadX = 0;
    this.threadY = 0;
  }

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    this.setDepthHalf(OBSTACLE.DEPTH_HALF);

    const tx = config.targetX;
    const ty = config.targetY;
    const safeHalf = Math.min(config.openingHalf, openingLimitInBox(tx, ty));
    const thread = SPLIT_THREAD_HALF;
    const separation = safeHalf + SPLIT.WALL + thread;
    const margin = OPENING_BOUND - LARGEST_REQUIRED_OPENING;

    this.safeX = tx;
    this.safeY = ty;

    // The fallback after this gate covers both holes plus the largest margin
    // the validator can demand; every point of that must fit in the bound.
    const fits = Math.abs(tx) <= margin && Math.abs(ty) <= margin;
    const start = rng.int(0, DIRECTIONS.length);
    for (let i = 0; i < DIRECTIONS.length && fits; i += 1) {
      const [axis, sign] = DIRECTIONS[(start + i) % DIRECTIONS.length]!;
      const slotX = axis === 'x' ? tx + sign * separation : tx;
      const slotY = axis === 'y' ? ty + sign * separation : ty;
      if (Math.abs(slotX) > margin || Math.abs(slotY) > margin) continue;

      this.hasThread = true;
      this.threadX = slotX;
      this.threadY = slotY;
      addSlabWithTwinHoles(
        this.parts,
        axis,
        axis === 'x' ? ty : tx,
        { c: axis === 'x' ? tx : ty, half: safeHalf, lip: 'accent' },
        { c: axis === 'x' ? slotX : slotY, half: thread, lip: 'bonus' },
        FRAME_OUTER,
        OBSTACLE.DEPTH_HALF,
        'primary',
      );
      break;
    }

    if (!this.hasThread) {
      // No room for a slot here: a gate with no declared way through, which
      // the validator rejects so the generator picks something else.
      addSlabWithRectHole(this.parts, tx, ty, safeHalf, safeHalf, FRAME_OUTER, OBSTACLE.DEPTH_HALF, 'primary');
      return;
    }

    this.openings.push({ cx: tx, cy: ty, hx: safeHalf, hy: safeHalf, shape: 'rect', spins: false });
    this.openings.push({
      cx: this.threadX,
      cy: this.threadY,
      hx: thread,
      hy: thread,
      shape: 'rect',
      spins: false,
    });
    this.plannedHalf = safeHalf;
  }

  /** Leaving through the safe hole may mean leaving through the slot instead. */
  override exitRegion(opening: Opening, out: ExitRegion): ExitRegion {
    super.exitRegion(opening, out);
    const isSafe =
      Math.abs(opening.cx - this.safeX) < 1e-9 && Math.abs(opening.cy - this.safeY) < 1e-9;
    if (!this.hasThread || !isSafe) return out;
    out.x = (this.safeX + this.threadX) / 2;
    out.y = (this.safeY + this.threadY) / 2;
    out.slackX = Math.abs(this.threadX - this.safeX) / 2;
    out.slackY = Math.abs(this.threadY - this.safeY) / 2;
    return out;
  }

  override bonusAt(x: number, y: number): boolean {
    return (
      this.hasThread &&
      Math.abs(x - this.threadX) <= SPLIT_THREAD_HALF &&
      Math.abs(y - this.threadY) <= SPLIT_THREAD_HALF
    );
  }
}
