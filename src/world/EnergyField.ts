/**
 * TURBINE RUSH — where energy cells and power-ups are, and when they are caught.
 *
 * Cells are placed as each obstacle is generated, from a random stream of their
 * own, so they can never change an obstacle course. Like obstacles they hold
 * the run distance at which they reach the player, not a moving position.
 */

import { ENERGY } from '../config/EnergyConfig';
import { MOVEMENT, WORLD } from '../config/GameConfig';
import { POWER, POWER_KINDS, type PowerKind } from '../config/PowerConfig';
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
  /** Set on a power-up, which hangs in a cell's place. */
  power: PowerKind | null;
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
const POWER_SALT = 0x70e25a17;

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
  /** The magnet pulled it in, from further off than the ship could touch. */
  pulled = false;
  /** Set by the game: energy comes to the ship by itself. */
  magnet = false;
  /** Turned off only to compare a run with and without power-ups. */
  allowPowers = true;
  /** Set by the game: the ship has a shield, so another would be no use. */
  shielded = false;

  private rng: RngLike = new Rng(SEED_SALT);
  /** Run distance at which the last obstacle's far side reaches the player. */
  private clearFrom = 0;
  /** Run time before which no further cell is placed. */
  private nextAt: number = ENERGY.FIRST_SECONDS;
  /** When the last one placed, of either sort, arrives. */
  private lastAt = -Infinity;
  /** The same for power-ups, which have their own random stream too. */
  private powerRng: RngLike = new Rng(POWER_SALT);
  private nextPowerAt: number = POWER.FIRST_SECONDS;
  /** Kinds still to come before all three have been round again. */
  private readonly bag: PowerKind[] = ['SHIELD'];

  reset(seed: number): void {
    this.rng = new Rng((seed ^ SEED_SALT) >>> 0);
    this.nextAt = ENERGY.FIRST_SECONDS;
    this.lastAt = -Infinity;
    this.powerRng = new Rng((seed ^ POWER_SALT) >>> 0);
    this.nextPowerAt = POWER.FIRST_SECONDS;
    this.bag.length = 0;
    this.bag.push('SHIELD');
    this.magnet = false;
    this.shielded = false;
    this.clear(0);
  }

  /** Removes every cell. New ones start beyond `distance`. */
  clear(distance: number): void {
    this.cells.length = 0;
    this.caught = null;
    this.clearFrom = distance;
  }

  /** Places what is due, a power-up or a cell, with a newly generated obstacle. */
  plan(obstacle: BaseObstacle, approach: EnergyApproach): void {
    const target = obstacle.getOpenings(obstacle.tCross)[0];
    if (target && this.placePower(obstacle, approach, target.cx, target.cy)) {
      this.lastAt = obstacle.tCross;
      this.nextAt = Math.max(this.nextAt, obstacle.tCross + POWER.APART_SECONDS);
    } else if (target && obstacle.tCross >= this.nextAt && this.cells.length < ENERGY.MAX_CELLS) {
      const wantsCore = this.rng.chance(ENERGY.CORE_CHANCE);
      const angle = this.rng.range(0, Math.PI * 2);
      const wait = this.rng.range(ENERGY.GAP_SECONDS_MIN, ENERGY.GAP_SECONDS_MAX);
      const placed =
        obstacle instanceof SerpentTube
          ? this.placeInTube(obstacle)
          : (wantsCore && this.placeCore(obstacle, approach, target.cx, target.cy, angle)) ||
            this.placeCell(obstacle, approach, target.cx, target.cy, angle);
      // With no good spot here, the next obstacle gets the chance instead.
      if (placed) {
        this.lastAt = obstacle.tCross;
        this.nextAt = obstacle.tCross + wait;
      }
    }
    this.clearFrom = obstacle.zeroDistance + Math.max(obstacle.depthHalf, obstacle.trailingLength);
  }

  /** A power-up in the open, if one is due and there is room for it. */
  private placePower(obstacle: BaseObstacle, approach: EnergyApproach, x: number, y: number): boolean {
    if (
      !this.allowPowers ||
      obstacle.tCross < Math.max(this.nextPowerAt, this.lastAt + POWER.APART_SECONDS) ||
      this.cells.length >= ENERGY.MAX_CELLS
    ) {
      return false;
    }
    const angle = this.powerRng.range(0, Math.PI * 2);
    if (!this.placeCell(obstacle, approach, x, y, angle)) return false;
    this.cells[this.cells.length - 1]!.power = this.nextKind();
    this.nextPowerAt =
      obstacle.tCross + this.powerRng.range(POWER.GAP_SECONDS_MIN, POWER.GAP_SECONDS_MAX);
    return true;
  }

  /** Every kind comes round before any repeats, passing over a shield not needed. */
  private nextKind(): PowerKind {
    for (;;) {
      const index = this.bag.findIndex((kind) => kind !== 'SHIELD' || !this.shielded);
      if (index >= 0) return this.bag.splice(index, 1)[0]!;
      const fresh = [...POWER_KINDS];
      while (fresh.length > 0) {
        this.bag.push(fresh.splice(this.powerRng.int(0, fresh.length), 1)[0]!);
      }
    }
  }

  private add(x: number, y: number, zeroDistance: number, core: boolean): true {
    this.cells.push({ x, y, zeroDistance, core, power: null });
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

  /**
   * Catches the cell whose ring the player is flying through, and drops what is
   * behind. `blockedFrom` is where the next obstacle stands: the magnet never
   * pulls anything through a wall.
   */
  step(distance: number, player: Player, blockedFrom = Infinity): void {
    this.caught = null;
    this.pulled = false;
    for (let i = this.cells.length - 1; i >= 0; i -= 1) {
      const cell = this.cells[i]!;
      const ahead = cell.zeroDistance - distance;
      const pulled =
        this.magnet &&
        cell.power === null &&
        ahead <= POWER.MAGNET_AHEAD &&
        cell.zeroDistance <= blockedFrom;
      if (ahead > ENERGY.CATCH_AHEAD && !pulled) continue;
      const caught =
        this.caught === null &&
        (pulled || Math.hypot(player.x - cell.x, player.y - cell.y) <= catchRadius(cell.core));
      if (!caught && ahead > -ENERGY.CATCH_BEHIND) continue;
      this.cells[i] = this.cells[this.cells.length - 1]!;
      this.cells.pop();
      if (caught) {
        this.caught = cell;
        this.pulled = pulled;
      }
    }
  }
}
