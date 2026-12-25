/**
 * VOIDRUSH — constrained obstacle generation.
 *
 * [PRD 18] Generation is constrained, not random. The generator samples the
 * next opening *inside* the player's proven reach envelope and then hands the
 * result to the independent validator; nothing reaches the world unproven.
 * Sampling inside the envelope rather than rejecting outside it is why the
 * fallback rate stays near zero instead of climbing with difficulty.
 *
 * [PRD 21] If every candidate fails, a guaranteed-safe fallback is emitted: a
 * static gate with the widest legal opening, centred exactly where the player
 * already is. After a split gate the player may be in either of two holes, so
 * the fallback's opening is widened to cover the whole region they could be in.
 */

import { DIFFICULTY, TYPE_WEIGHTS } from '../config/DifficultyConfig';
import { LARGEST_REQUIRED_OPENING } from '../config/ArchetypeConfig';
import { GENERATION, MOVEMENT, WORLD } from '../config/GameConfig';
import type { DifficultyManager } from '../game/DifficultyManager';
import { createDifficultyState } from '../game/DifficultyManager';
import type { ObstacleFactory } from '../obstacles/ObstacleFactory';
import type { BaseObstacle } from '../obstacles/Obstacle';
import {
  validateReachability,
  type ReachabilityRequest,
  type ReachabilityResult,
} from '../obstacles/ReachabilityValidator';
import { OPENING_BOUND, minimumOpening } from '../obstacles/shapes';
import { weightedPick } from '../utils/Random';
import { clamp } from '../utils/MathUtils';
import type { DifficultyState, ObstacleType, RngLike } from '../types';

export interface GenerationStats {
  generated: number;
  fallbacks: number;
  attempts: number;
  byType: Map<ObstacleType, number>;
}

export class ObstacleGenerator {
  private readonly factory: ObstacleFactory;
  private readonly difficulty: DifficultyManager;
  private readonly scratchDifficulty: DifficultyState = createDifficultyState();

  private rng: RngLike;
  private lateralSpeed = MOVEMENT.MAX_LATERAL_SPEED;

  /**
   * Where the player provably is after the last committed obstacle: the centre
   * of a region, and its per-axis half-extent (zero unless that obstacle had
   * more than one way through).
   */
  private prevX = 0;
  private prevY = 0;
  private prevSlackX = 0;
  private prevSlackY = 0;
  private prevTCross = 0;
  /** Accumulated distance at which the next obstacle should reach z = 0. */
  private nextZeroDistance = 0;
  private nextId = 1;
  /** The last committed archetype, so the same one rarely comes twice running. */
  private lastType: ObstacleType | null = null;
  /** Development aid: when set, every candidate is this archetype. */
  private typeOverride: ObstacleType | null = null;

  readonly stats: GenerationStats = {
    generated: 0,
    fallbacks: 0,
    attempts: 0,
    byType: new Map<ObstacleType, number>(),
  };

  /**
   * The envelope the most recent obstacle was proved against, and whether the
   * safe fallback had to be used. Exposed so tests can re-run the proof
   * independently rather than taking the generator's word for it.
   */
  lastRequest: ReachabilityRequest | null = null;
  lastUsedFallback = false;

  constructor(factory: ObstacleFactory, difficulty: DifficultyManager, rng: RngLike) {
    this.factory = factory;
    this.difficulty = difficulty;
    this.rng = rng;
  }

  reset(rng: RngLike, lateralSpeed: number): void {
    this.rng = rng;
    this.lateralSpeed = lateralSpeed;
    this.prevX = 0;
    this.prevY = 0;
    this.prevSlackX = 0;
    this.prevSlackY = 0;
    this.prevTCross = 0;
    // The run opens with a short stretch of clear air, measured in seconds of
    // flight rather than distance so it reads the same whatever the speed.
    this.nextZeroDistance = this.difficulty.distanceAt(DIFFICULTY.FIRST_OBSTACLE_SECONDS);
    this.nextId = 1;
    this.lastType = null;
    this.stats.generated = 0;
    this.stats.fallbacks = 0;
    this.stats.attempts = 0;
    this.stats.byType.clear();
  }

  /**
   * Plans afresh mid-run from where the player is now, leaving `clearSeconds`
   * of empty flight first. The random sequence and the ids carry on.
   */
  replan(x: number, y: number, time: number, clearSeconds: number): void {
    this.prevX = x;
    this.prevY = y;
    this.prevSlackX = 0;
    this.prevSlackY = 0;
    this.prevTCross = time;
    this.nextZeroDistance = this.difficulty.distanceAt(time + clearSeconds);
    this.lastType = null;
  }

  /** Distance at which the next obstacle will reach the player. */
  get pendingZeroDistance(): number {
    return this.nextZeroDistance;
  }

  /**
   * Updates the reach envelope mid-run. Lowering the sensitivity setting during
   * a run makes the player slower than the generator assumed, which would leave
   * already-planned obstacles unreachable, so the envelope has to follow it.
   */
  setLateralSpeed(lateralSpeed: number): void {
    this.lateralSpeed = lateralSpeed;
  }

  get currentLateralSpeed(): number {
    return this.lateralSpeed;
  }

  /**
   * Development aid: forces every candidate to one archetype, or restores the
   * difficulty tables with `null`. Survives `reset`, so it holds across runs.
   * Every candidate is still proved, and the fallback still applies.
   */
  setTypeOverride(type: ObstacleType | null): void {
    this.typeOverride = type;
  }

  /**
   * Builds and proves the next obstacle in the sequence, advancing the planner.
   */
  generate(): BaseObstacle {
    const zeroDistance = this.nextZeroDistance;
    const tCross = this.difficulty.timeAtDistance(zeroDistance);
    const state = this.difficulty.stateAt(tCross, this.scratchDifficulty);

    const request: ReachabilityRequest = {
      prevX: this.prevX,
      prevY: this.prevY,
      prevTCross: this.prevTCross,
      lateralSpeed: this.lateralSpeed,
      tau: MOVEMENT.TAU,
      reachMargin: state.reachMargin,
      prevSlackX: this.prevSlackX,
      prevSlackY: this.prevSlackY,
    };

    this.lastRequest = request;
    this.lastUsedFallback = false;

    const table = TYPE_WEIGHTS[state.tier];
    let exitTCross = tCross;
    let committed: BaseObstacle | null = null;

    for (let attempt = 0; attempt < GENERATION.MAX_ATTEMPTS; attempt += 1) {
      this.stats.attempts += 1;
      // The pick is drawn even under an override, so overriding the type
      // leaves the rest of the random sequence unchanged.
      let picked = weightedPick(this.rng, table);
      if (picked === this.lastType) picked = weightedPick(this.rng, table);
      const type = this.typeOverride ?? picked;
      const candidate = this.buildCandidate(type, zeroDistance, tCross, state);
      const proof = validateReachability(candidate, tCross, request);
      if (proof.ok) {
        this.commitRegion(proof);
        exitTCross = proof.exitTCross;
        committed = candidate;
        break;
      }
      this.factory.release(candidate);
    }

    if (!committed) {
      committed = this.buildFallback(zeroDistance, tCross, state);
      const proof = validateReachability(committed, tCross, request);
      if (proof.ok) {
        this.commitRegion(proof);
      } else {
        this.prevX = committed.plannedX;
        this.prevY = committed.plannedY;
        this.prevSlackX = 0;
        this.prevSlackY = 0;
      }
      exitTCross = proof.ok ? proof.exitTCross : tCross;
      this.lastUsedFallback = true;
      this.stats.fallbacks += 1;
    }

    // The next obstacle is planned from when the player actually leaves this
    // one: for a combination that is its last layer, after its centre. A body
    // that trails far behind its origin pushes the next one back by as much,
    // so the gap after it is a full spacing.
    this.prevTCross = exitTCross;
    this.nextZeroDistance = zeroDistance + committed.trailingLength + state.spacing;
    this.lastType = committed.type;
    this.stats.generated += 1;
    this.stats.byType.set(committed.type, (this.stats.byType.get(committed.type) ?? 0) + 1);

    return committed;
  }

  private commitRegion(proof: ReachabilityResult): void {
    this.prevX = proof.regionX;
    this.prevY = proof.regionY;
    this.prevSlackX = proof.slackX;
    this.prevSlackY = proof.slackY;
  }

  /**
   * Samples a target inside the reach envelope and builds that archetype. With
   * a region rather than a point to start from, the envelope shrinks by the
   * region's half-extent, so every point of it can still make the distance.
   */
  private buildCandidate(
    type: ObstacleType,
    zeroDistance: number,
    tCross: number,
    state: DifficultyState,
  ): BaseObstacle {
    const travel = tCross - this.prevTCross;
    const usable = Math.max(0, travel - GENERATION.REACH_TAU_CHARGE * MOVEMENT.TAU);
    const budget = this.lateralSpeed * usable * GENERATION.REACH_SAFETY;
    const bound = Math.max(0, OPENING_BOUND - state.openingHalf);

    const targetX = this.sampleAxis(this.prevX, Math.max(0, budget - this.prevSlackX), bound);
    const targetY = this.sampleAxis(this.prevY, Math.max(0, budget - this.prevSlackY), bound);

    const obstacle = this.factory.acquire(type);
    obstacle.spawn(
      {
        id: this.nextId,
        z: WORLD.SPAWN_Z,
        tCross,
        targetX,
        targetY,
        openingHalf: state.openingHalf,
        difficulty: state.d,
        overdrive: state.overdrive,
        speed: state.speed,
      },
      this.rng,
    );
    this.nextId += 1;
    obstacle.zeroDistance = zeroDistance;
    return obstacle;
  }

  /**
   * [PRD 21] The guaranteed-safe shape: widest gap, centred where the player
   * is. When the player may be anywhere in a region, the gap is a rectangle
   * that covers the whole region plus the opening the validator demands, so
   * no point of it has to move at all. Split gates only place their holes
   * where that rectangle fits inside the opening bound.
   */
  private buildFallback(
    zeroDistance: number,
    tCross: number,
    state: DifficultyState,
  ): BaseObstacle {
    const obstacle = this.factory.acquire('STATIC_GATE');
    const hasSlack = this.prevSlackX > 0 || this.prevSlackY > 0;
    if (!hasSlack) {
      const bound = Math.max(0, OPENING_BOUND - state.openingHalf);
      obstacle.spawn(
        {
          id: this.nextId,
          z: WORLD.SPAWN_Z,
          tCross,
          targetX: clamp(this.prevX, -bound, bound),
          targetY: clamp(this.prevY, -bound, bound),
          openingHalf: state.openingHalf,
          difficulty: state.d,
          overdrive: state.overdrive,
          speed: state.speed,
        },
        this.rng,
      );
    } else {
      // Never below what any difficulty demands, so the rectangle is valid
      // whatever the reach margin.
      const cover = Math.max(minimumOpening(state.reachMargin), LARGEST_REQUIRED_OPENING);
      const halfX = this.prevSlackX + cover;
      const halfY = this.prevSlackY + cover;
      const boundX = Math.max(0, OPENING_BOUND - halfX);
      const boundY = Math.max(0, OPENING_BOUND - halfY);
      obstacle.spawn(
        {
          id: this.nextId,
          z: WORLD.SPAWN_Z,
          tCross,
          targetX: clamp(this.prevX, -boundX, boundX),
          targetY: clamp(this.prevY, -boundY, boundY),
          openingHalf: state.openingHalf,
          openingHalfX: halfX,
          openingHalfY: halfY,
          difficulty: state.d,
          overdrive: state.overdrive,
          speed: state.speed,
        },
        this.rng,
      );
    }
    this.nextId += 1;
    obstacle.zeroDistance = zeroDistance;
    return obstacle;
  }

  private sampleAxis(centre: number, budget: number, bound: number): number {
    const low = Math.max(-bound, centre - budget);
    const high = Math.min(bound, centre + budget);
    if (low >= high) return clamp(centre, -bound, bound);
    return this.rng.range(low, high);
  }

  get fallbackRate(): number {
    return this.stats.generated === 0 ? 0 : this.stats.fallbacks / this.stats.generated;
  }
}
