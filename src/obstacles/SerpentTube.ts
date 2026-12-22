/**
 * Serpent — a long block with a bore that drifts sideways along its length.
 * The player enters through the mouth and has to slide with the bore while
 * inside, rather than holding one line as a cage asks.
 *
 * The block is a run of contiguous sections, each a full plate with a round
 * bore, so like every other body it reaches the widest tunnel wall. The bore
 * holds still for the first sections, drifts at a constant lateral speed, then
 * holds still again for the last.
 *
 * The body is anchored by its mouth, the way a gate is anchored by its slab:
 * the body's origin is the centre of the first section, `tCross` is when the
 * mouth meets the player, and the rest of the tube trails behind it. The
 * generator pushes the next obstacle back by that trailing length, so a long
 * tube never eats into the gap after it.
 *
 * The drift always exceeds 2 (bore - radius) on one axis, so no straight line passes
 * through both the mouth and the exit: holding still is never an option.
 *
 * Fairness: the reachability validator proves the mouth like any opening, then
 * flies a reference pilot through the bore using digital input only, the
 * strictest control scheme, at the player's actual lateral speed. The serpent
 * is committed only if that pilot keeps a clearance margin all the way through
 * (see `validateSerpent`).
 */

import { SERPENT } from '../config/ArchetypeConfig';
import { WORLD } from '../config/GameConfig';
import { lerp } from '../utils/MathUtils';
import type { ObstacleSpawnConfig, ObstacleType, RngLike } from '../types';
import { BaseObstacle } from './Obstacle';
import {
  FRAME_OUTER,
  LIP,
  OPENING_BOUND,
  TRIM,
  addPlateWithRoundHole,
  addRing,
  offsetPartsZ,
  openingLimitInBox,
} from './shapes';

/** Unit drift directions: the four axes and the four diagonals. */
const DIRECTIONS: ReadonlyArray<readonly [number, number]> = Object.freeze([
  [1, 0],
  [Math.SQRT1_2, Math.SQRT1_2],
  [0, 1],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [-1, 0],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [0, -1],
  [Math.SQRT1_2, -Math.SQRT1_2],
] as const);

/** A point on the bore's centre line. */
export interface BorePoint {
  x: number;
  y: number;
}

export class SerpentTube extends BaseObstacle {
  readonly type: ObstacleType = 'SERPENT';

  /** False when the tube could not be built; it then declares no openings and is rejected. */
  fitted = false;
  /** Section centres along Z: 0 at the mouth, then further from the player. */
  readonly sectionZ: number[] = [];
  /** Bore centre of each section. */
  readonly boreX: number[] = [];
  readonly boreY: number[] = [];
  bore = 0;
  /** Total lateral drift from mouth to exit. */
  drift = 0;
  /** Forward speed the timings were planned at. */
  speed = 0;
  /** When the last section's centre reaches the player plane. */
  exitTCross = 0;

  override reset(): void {
    super.reset();
    this.fitted = false;
    this.sectionZ.length = 0;
    this.boreX.length = 0;
    this.boreY.length = 0;
    this.bore = 0;
    this.drift = 0;
    this.speed = 0;
    this.exitTCross = 0;
  }

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    const sectionHalf = SERPENT.SECTION_DEPTH_HALF;
    const sectionDepth = sectionHalf * 2;
    const speed = Math.max(config.speed, 1);
    this.speed = speed;

    const tx = config.targetX;
    const ty = config.targetY;
    const bore = Math.min(
      lerp(SERPENT.BORE_START, SERPENT.BORE_END, config.difficulty),
      openingLimitInBox(tx, ty),
    );
    this.bore = bore;

    // Drift per section at the planned speed. A straight line fits through
    // mouth and exit only while the drift is at most 2 (bore - radius): the
    // drift is sized so that one axis alone always exceeds that.
    const driftSpeed = lerp(SERPENT.DRIFT_SPEED_START, SERPENT.DRIFT_SPEED_END, config.difficulty);
    const step = (driftSpeed * sectionDepth) / speed;
    const needed = 2 * (bore - WORLD.PLAYER_RADIUS) + SERPENT.DRIFT_BEYOND;

    // The first direction, from a random start, whose whole bore stays inside
    // the opening bound and whose tube is not too long.
    let dirX = 0;
    let dirY = 0;
    let drifting = 0;
    let fits = false;
    if (bore >= SERPENT.BORE_END) {
      const start = rng.int(0, DIRECTIONS.length);
      for (let i = 0; i < DIRECTIONS.length && !fits; i += 1) {
        const [dx, dy] = DIRECTIONS[(start + i) % DIRECTIONS.length]!;
        const sections = Math.ceil(needed / (step * Math.max(Math.abs(dx), Math.abs(dy))));
        const reach = step * sections;
        const endX = tx + dx * reach;
        const endY = ty + dy * reach;
        if (
          SERPENT.ENTRY_STRAIGHT + sections + SERPENT.EXIT_STRAIGHT <= SERPENT.SECTIONS_MAX &&
          Math.abs(endX) + bore <= OPENING_BOUND &&
          Math.abs(endY) + bore <= OPENING_BOUND
        ) {
          dirX = dx;
          dirY = dy;
          drifting = sections;
          fits = true;
        }
      }
    }
    const count = SERPENT.ENTRY_STRAIGHT + drifting + SERPENT.EXIT_STRAIGHT;

    if (!fits) {
      // A plain wall with no declared way through, which the validator rejects.
      this.setDepthHalf(sectionHalf * TRIM.LIP);
      addRing(this.parts, 0, 0, 0, 0, FRAME_OUTER, sectionHalf, false, 'primary');
      return;
    }

    this.fitted = true;
    this.drift = step * drifting;
    // Symmetric about the origin, as every body is: the space ahead of the
    // mouth is simply empty.
    this.setDepthHalf((count - 1) * sectionDepth + sectionHalf * TRIM.LIP);

    for (let k = 0; k < count; k += 1) {
      const drifted = Math.min(drifting, Math.max(0, k - SERPENT.ENTRY_STRAIGHT + 1));
      const cx = tx + dirX * step * drifted;
      const cy = ty + dirY * step * drifted;
      const oz = -sectionDepth * k;
      this.sectionZ.push(oz);
      this.boreX.push(cx);
      this.boreY.push(cy);

      const from = this.parts.length;
      if (k === 0) {
        // The mouth is dressed like any round port.
        addPlateWithRoundHole(this.parts, cx, cy, bore, FRAME_OUTER, sectionHalf, false, 'primary');
      } else {
        const lit = k === count - 1 || k % SERPENT.RIB_EVERY === 0;
        const reach = FRAME_OUTER + Math.hypot(cx, cy);
        addRing(this.parts, cx, cy, 0, lit ? bore + LIP : bore, reach, sectionHalf, false, k % 2 === 0 ? 'primary' : 'secondary');
        if (lit) addRing(this.parts, cx, cy, 0, bore, bore + LIP, sectionHalf, false, 'accent');
      }
      offsetPartsZ(this.parts, from, oz);
    }

    this.exitTCross = config.tCross + this.trailingLength / speed;
    this.openings.push({ cx: tx, cy: ty, hx: bore, hy: bore, shape: 'circle', spins: false });
    // The next obstacle chains from the bore's exit.
    this.plannedX = this.exitX;
    this.plannedY = this.exitY;
    this.plannedHalf = bore;
  }

  /** How far the tube reaches behind its mouth: the next obstacle is pushed back by this. */
  override get trailingLength(): number {
    const last = this.sectionZ[this.sectionZ.length - 1];
    return last === undefined ? 0 : -last;
  }

  /** When the mouth's centre reaches the player plane. */
  get entryTCross(): number {
    return this.tCross;
  }

  /** The body's origin Z at time `t`, at the speed it was planned for. */
  zAt(t: number): number {
    return (t - this.tCross) * this.speed;
  }

  /**
   * The bore's centre line where it meets the player plane at time `t`,
   * interpolated between section centres so that a pilot following it never
   * has to jump at a section boundary. Clamped to the mouth before entry and
   * to the exit after.
   */
  pathAt(t: number, out: BorePoint): BorePoint {
    const count = this.sectionZ.length;
    if (count === 0) {
      out.x = 0;
      out.y = 0;
      return out;
    }
    // Where along the body the player plane sits, in the body's own Z.
    const local = -this.zAt(t);
    if (local >= this.sectionZ[0]!) {
      out.x = this.boreX[0]!;
      out.y = this.boreY[0]!;
      return out;
    }
    for (let k = 0; k < count - 1; k += 1) {
      const near = this.sectionZ[k]!;
      const far = this.sectionZ[k + 1]!;
      if (local <= near && local >= far) {
        const f = (near - local) / (near - far);
        out.x = lerp(this.boreX[k]!, this.boreX[k + 1]!, f);
        out.y = lerp(this.boreY[k]!, this.boreY[k + 1]!, f);
        return out;
      }
    }
    out.x = this.boreX[count - 1]!;
    out.y = this.boreY[count - 1]!;
    return out;
  }

  get exitX(): number {
    return this.boreX[this.boreX.length - 1] ?? 0;
  }

  get exitY(): number {
    return this.boreY[this.boreY.length - 1] ?? 0;
  }
}
