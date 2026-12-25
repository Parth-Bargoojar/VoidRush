/**
 * TURBINE RUSH — where energy cells are and when they are caught.
 *
 * Cells are placed as each obstacle is generated, from a random stream of their
 * own, so they can never change an obstacle course. Like obstacles they hold
 * the run distance at which they reach the player, not a moving position.
 */

import { ENERGY } from '../config/EnergyConfig';
import { MOVEMENT, WORLD } from '../config/GameConfig';
import type { BaseObstacle } from '../obstacles/Obstacle';
import { SerpentTube, type BorePoint } from '../obstacles/SerpentTube';
import type { ObstacleType, Player, RngLike } from '../types';
import { Rng } from '../utils/Random';

export interface EnergyCell {
  x: number;
  y: number;
  zeroDistance: number;
  /** Near an opening's edge, and worth more. */
  core: boolean;
}

/** What the placement needs to know about the flight to an obstacle. */
export interface EnergyApproach {
  /** Where the player provably is before the flight, and when it starts. */
  fromX: number;
  fromY: number;
  fromTime: number;
  lateralSpeed: number;
}

/** Keeps the cells' random stream apart from the obstacles'. */
const SEED_SALT = 0x3e4e6e55;

const smooth = (t: number): number => t * t * (3 - 2 * t);

const BORE: BorePoint = { x: 0, y: 0 };

export function catchRadius(core: boolean): number {
  return core ? ENERGY.CORE_RADIUS : ENERGY.CELL_RADIUS;
}

/**
 * Obstacles whose opening holds still. A core stays where it is, so in any other
 * the walls would sweep through it on the way.
 */
const STILL: ReadonlySet<ObstacleType> = new Set<ObstacleType>([
  'STATIC_GATE',
  'RING',
  'BULLSEYE',
  'SPLIT_GATE',
  'FEINT_GATE',
]);

export class EnergyField {
  /** Live cells, in no particular order. */
  readonly cells: EnergyCell[] = [];
  /** The cell caught during the most recent step, if any. Valid until the next. */
  caught: EnergyCell | null = null;

  private rng: RngLike = new Rng(SEED_SALT);
  /** Run distance at which the last obstacle's far side reaches the player. */
  private clearFrom = 0;
  /** Run time before which no further cell is placed. */
  private nextAt: number = ENERGY.FIRST_SECONDS;

  reset(seed: number): void {
    this.rng = new Rng((seed ^ SEED_SALT) >>> 0);
    this.nextAt = ENERGY.FIRST_SECONDS;
    this.clear(0);
  }

  /** Removes every cell. New ones start beyond `distance`. */
  clear(distance: number): void {
    this.cells.length = 0;
    this.caught = null;
    this.clearFrom = distance;
  }

  /** Places the cell, if one is due, that goes with a newly generated obstacle. */
  plan(obstacle: BaseObstacle, approach: EnergyApproach): void {
    const target = obstacle.getOpenings(obstacle.tCross)[0];
    if (target && obstacle.tCross >= this.nextAt && this.cells.length < ENERGY.MAX_CELLS) {
      const wantsCore = this.rng.chance(ENERGY.CORE_CHANCE);
      const angle = this.rng.range(0, Math.PI * 2);
      const wait = this.rng.range(ENERGY.GAP_SECONDS_MIN, ENERGY.GAP_SECONDS_MAX);
      const placed =
        obstacle instanceof SerpentTube
          ? this.placeInTube(obstacle)
          : (wantsCore && this.placeCore(obstacle, approach, target.cx, target.cy, angle)) ||
            this.placeCell(obstacle, approach, target.cx, target.cy, angle);
      // With no good spot here, the next obstacle gets the chance instead.
      if (placed) this.nextAt = obstacle.tCross + wait;
    }
    this.clearFrom = obstacle.zeroDistance + Math.max(obstacle.depthHalf, obstacle.trailingLength);
  }

  private add(x: number, y: number, zeroDistance: number, core: boolean): true {
    this.cells.push({ x, y, zeroDistance, core });
    return true;
  }

  /** A cell in the open, off the direct line but well within reach of it. */
  private placeCell(
    obstacle: BaseObstacle,
    approach: EnergyApproach,
    x: number,
    y: number,
    angle: number,
  ): boolean {
    const gap = obstacle.zeroDistance - this.clearFrom;
    const along =
      ENERGY.CELL_ALONG_MIN +
      (ENERGY.CELL_ALONG_MAX - ENERGY.CELL_ALONG_MIN) * this.rng.range(0, 1);
    const at = this.clearFrom + gap * along;
    if (
      at - this.clearFrom < ENERGY.CELL_MARGIN ||
      obstacle.zeroDistance - obstacle.depthHalf - at < ENERGY.CELL_MARGIN
    ) {
      return false;
    }
    const k = smooth(along);
    const lineX = approach.fromX + (x - approach.fromX) * k;
    const lineY = approach.fromY + (y - approach.fromY) * k;
    const flight = obstacle.tCross - approach.fromTime;
    const speed = approach.lateralSpeed * ENERGY.REACH;
    const reachIn = speed * Math.max(0, flight * along - MOVEMENT.TAU);
    const reachOut = speed * Math.max(0, flight * (1 - along) - MOVEMENT.TAU);
    // Turn round the line, furthest first, until the detour fits the flight.
    for (let i = 0; i < 12; i += 1) {
      const side = angle + ((i % 4) * Math.PI) / 2;
      const offset =
        ENERGY.CELL_OFFSET_MAX -
        ((ENERGY.CELL_OFFSET_MAX - ENERGY.CELL_OFFSET_MIN) * Math.floor(i / 4)) / 2;
      const cx = lineX + Math.cos(side) * offset;
      const cy = lineY + Math.sin(side) * offset;
      if (Math.abs(cx) > WORLD.PLAYER_CLAMP || Math.abs(cy) > WORLD.PLAYER_CLAMP) continue;
      // Reaching the catch radius is enough, but leave that as slack.
      if (Math.hypot(cx - approach.fromX, cy - approach.fromY) > reachIn) continue;
      if (Math.hypot(cx - x, cy - y) > reachOut) continue;
      return this.add(cx, cy, at, false);
    }
    return false;
  }

  /** One cell half-way down a tube, on the bore the player is following. */
  private placeInTube(tube: SerpentTube): boolean {
    tube.pathAt((tube.tCross + tube.exitTCross) / 2, BORE);
    return this.add(BORE.x, BORE.y, tube.zeroDistance + tube.trailingLength / 2, false);
  }

  /** A core in the opening's plane, as near its edge as is safe. */
  private placeCore(
    obstacle: BaseObstacle,
    approach: EnergyApproach,
    x: number,
    y: number,
    angle: number,
  ): boolean {
    if (obstacle.tCross < ENERGY.CORE_FROM_SECONDS || !STILL.has(obstacle.type)) return false;
    const travel = obstacle.tCross - approach.fromTime - MOVEMENT.TAU;
    const reach = approach.lateralSpeed * Math.max(0, travel) * ENERGY.REACH;
    for (let i = 0; i < 4; i += 1) {
      const dx = Math.cos(angle + (i * Math.PI) / 2);
      const dy = Math.sin(angle + (i * Math.PI) / 2);
      let offset = 0;
      while (
        this.fits(obstacle, x + dx * (offset + ENERGY.CORE_STEP), y + dy * (offset + ENERGY.CORE_STEP))
      ) {
        offset += ENERGY.CORE_STEP;
      }
      if (offset < ENERGY.CORE_MIN_OFFSET) continue;
      const cx = x + dx * offset;
      const cy = y + dy * offset;
      if (Math.hypot(cx - approach.fromX, cy - approach.fromY) > reach) continue;
      return this.add(cx, cy, obstacle.zeroDistance, true);
    }
    return false;
  }

  /** True when the core's ring, and the ship, pass clear through (x, y). */
  private fits(obstacle: BaseObstacle, x: number, y: number): boolean {
    if (Math.abs(x) > WORLD.PLAYER_CLAMP || Math.abs(y) > WORLD.PLAYER_CLAMP) return false;
    const speed = obstacle.plannedSpeed;
    const depth = obstacle.depthHalf;
    // Entering, centred and leaving.
    for (let i = -2; i <= 2; i += 1) {
      const z = (depth * i) / 2;
      if (obstacle.distanceToSolid(x, y, 0, obstacle.tCross + z / speed, z) < ENERGY.CORE_CLEARANCE) {
        return false;
      }
    }
    return true;
  }

  /** Catches the cell whose ring the player is flying through, and drops what is behind. */
  step(distance: number, player: Player): void {
    this.caught = null;
    for (let i = this.cells.length - 1; i >= 0; i -= 1) {
      const cell = this.cells[i]!;
      const ahead = cell.zeroDistance - distance;
      if (ahead > ENERGY.CATCH_AHEAD) continue;
      const caught =
        this.caught === null &&
        Math.hypot(player.x - cell.x, player.y - cell.y) <= catchRadius(cell.core);
      if (!caught && ahead > -ENERGY.CATCH_BEHIND) continue;
      this.cells[i] = this.cells[this.cells.length - 1]!;
      this.cells.pop();
      if (caught) this.caught = cell;
    }
  }
}
