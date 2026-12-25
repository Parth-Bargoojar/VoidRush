/**
 * TURBINE RUSH — where energy cells are and when they are collected.
 *
 * Cells are placed as each obstacle is generated, from a random stream of their
 * own, so they can never change an obstacle course. Like obstacles they hold
 * the run distance at which they reach the player, not a moving position.
 */

import { ENERGY } from '../config/EnergyConfig';
import { MOVEMENT, WORLD } from '../config/GameConfig';
import type { BaseObstacle } from '../obstacles/Obstacle';
import { SerpentTube, type BorePoint } from '../obstacles/SerpentTube';
import type { Player, RngLike } from '../types';
import { Rng } from '../utils/Random';

export interface EnergyCell {
  x: number;
  y: number;
  zeroDistance: number;
  value: number;
  /** Close to an opening's edge, and worth more. */
  risky: boolean;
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

export class EnergyField {
  /** Live cells, in no particular order. */
  readonly cells: EnergyCell[] = [];
  /** Energy picked up during the most recent step. */
  collected = 0;

  private readonly spare: EnergyCell[] = [];
  private rng: RngLike = new Rng(SEED_SALT);
  /** Run distance at which the last obstacle's far side reaches the player. */
  private clearFrom = 0;

  reset(seed: number): void {
    this.rng = new Rng((seed ^ SEED_SALT) >>> 0);
    this.clear(0);
  }

  /** Removes every cell. New ones start beyond `distance`. */
  clear(distance: number): void {
    while (this.cells.length > 0) this.spare.push(this.cells.pop()!);
    this.collected = 0;
    this.clearFrom = distance;
  }

  /** Places the cells that go with a newly generated obstacle. */
  plan(obstacle: BaseObstacle, approach: EnergyApproach): void {
    // The same draws for every obstacle, whatever is placed, so a skipped cell
    // never shifts the ones after it.
    const trail = this.rng.chance(ENERGY.TRAIL_CHANCE);
    const count = this.rng.int(ENERGY.TRAIL_MIN, ENERGY.TRAIL_MAX + 1);
    const risk = this.rng.chance(ENERGY.RISK_CHANCE);
    const angle = this.rng.range(0, Math.PI * 2);

    const target = obstacle.getOpenings(obstacle.tCross)[0];
    if (target) {
      if (trail) this.placeTrail(obstacle, approach, target.cx, target.cy, count);
      if (obstacle instanceof SerpentTube) this.placeInTube(obstacle);
      else if (
        risk &&
        obstacle.tCross >= ENERGY.RISK_FROM_SECONDS &&
        // Its layers sit away from its centre plane, where the cell would go.
        obstacle.type !== 'COMBINATION'
      ) {
        this.placeRisky(obstacle, approach, target.cx, target.cy, angle);
      }
    }
    this.clearFrom = obstacle.zeroDistance + Math.max(obstacle.depthHalf, obstacle.trailingLength);
  }

  private add(x: number, y: number, zeroDistance: number, value: number, risky: boolean): void {
    if (this.cells.length >= ENERGY.MAX_CELLS) return;
    const cell = this.spare.pop() ?? { x: 0, y: 0, zeroDistance: 0, value: 0, risky: false };
    cell.x = x;
    cell.y = y;
    cell.zeroDistance = zeroDistance;
    cell.value = value;
    cell.risky = risky;
    this.cells.push(cell);
  }

  /** A line of cells from where the player is to the opening ahead. */
  private placeTrail(
    obstacle: BaseObstacle,
    approach: EnergyApproach,
    x: number,
    y: number,
    count: number,
  ): void {
    const gapStart = this.clearFrom;
    const gap = obstacle.zeroDistance - gapStart;
    const start = gapStart + Math.max(ENERGY.TRAIL_MARGIN, gap * 0.25);
    const end = obstacle.zeroDistance - obstacle.depthHalf - ENERGY.TRAIL_MARGIN;
    if (end - start < ENERGY.TRAIL_MIN_LENGTH) return;
    for (let i = 0; i < count; i += 1) {
      const at = start + ((end - start) * i) / (count - 1);
      const k = smooth((at - gapStart) / gap);
      this.add(
        approach.fromX + (x - approach.fromX) * k,
        approach.fromY + (y - approach.fromY) * k,
        at,
        ENERGY.TRAIL_VALUE,
        false,
      );
    }
  }

  /** Cells down the centre line of a tube, which the player has to follow anyway. */
  private placeInTube(tube: SerpentTube): void {
    const length = tube.trailingLength;
    for (let i = 0; i < ENERGY.TUBE_CELLS; i += 1) {
      const along = (i + 0.5) / ENERGY.TUBE_CELLS;
      tube.pathAt(tube.tCross + (tube.exitTCross - tube.tCross) * along, BORE);
      this.add(BORE.x, BORE.y, tube.zeroDistance + length * along, ENERGY.TRAIL_VALUE, false);
    }
  }

  /** One valuable cell in the opening's plane, as near its edge as is safe. */
  private placeRisky(
    obstacle: BaseObstacle,
    approach: EnergyApproach,
    x: number,
    y: number,
    angle: number,
  ): void {
    const travel = obstacle.tCross - approach.fromTime - MOVEMENT.TAU;
    const reach = approach.lateralSpeed * Math.max(0, travel) * ENERGY.RISK_REACH;
    // One side, or the other if the first is out of reach or too tight.
    for (const side of [angle, angle + Math.PI]) {
      const dx = Math.cos(side);
      const dy = Math.sin(side);
      let offset = 0;
      while (this.fits(obstacle, x + dx * (offset + ENERGY.RISK_STEP), y + dy * (offset + ENERGY.RISK_STEP))) {
        offset += ENERGY.RISK_STEP;
      }
      if (offset < ENERGY.RISK_MIN_OFFSET) continue;
      const cx = x + dx * offset;
      const cy = y + dy * offset;
      if (Math.hypot(cx - approach.fromX, cy - approach.fromY) > reach) continue;
      this.add(cx, cy, obstacle.zeroDistance, ENERGY.RISK_VALUE, true);
      return;
    }
  }

  /** True when the ship can pass straight through (x, y) with air to spare. */
  private fits(obstacle: BaseObstacle, x: number, y: number): boolean {
    if (Math.abs(x) > WORLD.PLAYER_CLAMP || Math.abs(y) > WORLD.PLAYER_CLAMP) return false;
    const speed = obstacle.plannedSpeed;
    const depth = obstacle.depthHalf;
    const needed = WORLD.PLAYER_RADIUS + ENERGY.RISK_CLEARANCE;
    // Entering, centred and leaving: a moving opening has to stay clear throughout.
    for (let i = -2; i <= 2; i += 1) {
      const z = (depth * i) / 2;
      if (obstacle.distanceToSolid(x, y, 0, obstacle.tCross + z / speed, z) < needed) return false;
    }
    return true;
  }

  /** Collects what the player flew through this step and drops what is behind. */
  step(distancePrev: number, distanceCur: number, player: Player): void {
    this.collected = 0;
    for (let i = this.cells.length - 1; i >= 0; i -= 1) {
      const cell = this.cells[i]!;
      if (cell.zeroDistance > distanceCur) continue;
      const u =
        distanceCur > distancePrev
          ? Math.max(0, (cell.zeroDistance - distancePrev) / (distanceCur - distancePrev))
          : 1;
      const x = player.prevX + (player.x - player.prevX) * u;
      const y = player.prevY + (player.y - player.prevY) * u;
      if (Math.hypot(x - cell.x, y - cell.y) <= ENERGY.COLLECT_RADIUS) this.collected += cell.value;
      // Level with the camera, so it leaves the view either way.
      this.cells[i] = this.cells[this.cells.length - 1]!;
      this.cells.pop();
      this.spare.push(cell);
    }
  }
}
