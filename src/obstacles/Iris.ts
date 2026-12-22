/**
 * Iris — four armoured leaves, behind a fixed round housing, that open and close around a fixed hole. The width and
 * the height breathe on independent phases, so the shape the player meets at
 * the crossing varies from a wide slit to a tall one to a square.
 *
 * The hole's centre never moves; what changes is its size. Fairness:
 *  - Each axis's half-extent is `base + amp * sin(rate * t + phase)`. The phase
 *    is solved so that across the whole crossing window the hole is at least as
 *    large as the generator asked for. Because the window is shorter than half
 *    a period, the smallest size inside it is at one of its edges, which is
 *    where the validator samples it.
 *  - Leaf edges move no faster than the slowest player setting.
 *  - Leaves reach past the widest tunnel wall by their full travel, so opening
 *    them never exposes a gap at the wall.
 */

import { IRIS, SLOWEST_LATERAL_SPEED } from '../config/ArchetypeConfig';
import { oscillationPeakSpeedFor } from '../config/DifficultyConfig';
import { GENERATION, OBSTACLE } from '../config/GameConfig';
import { lerp } from '../utils/MathUtils';
import type { ObstacleSpawnConfig, ObstacleType, Opening, PartRole, RngLike } from '../types';
import { CompoundObstacle } from './CompoundObstacle';
import { FRAME_OUTER, addBox, addHousing, openingLimitInBox } from './shapes';

const LEFT = 0;
const RIGHT = 1;
const BOTTOM = 2;
const TOP = 3;
const HOUSING = 4;

export class Iris extends CompoundObstacle {
  readonly type: ObstacleType = 'IRIS';

  /** Hole centre. */
  holeX = 0;
  holeY = 0;
  /** Half-extent with the leaves at rest; the leaves add `amplitude * sin(...)`. */
  baseHalf = 0;
  amplitude = 0;
  /** Oscillation frequency in Hz, shared by every leaf. */
  frequency = 0;
  phaseX = 0;
  phaseY = 0;

  constructor() {
    super(5);
  }

  override reset(): void {
    super.reset();
    this.holeX = 0;
    this.holeY = 0;
    this.baseHalf = 0;
    this.amplitude = 0;
    this.frequency = 0;
    this.phaseX = 0;
    this.phaseY = 0;
  }

  protected build(config: ObstacleSpawnConfig, rng: RngLike): void {
    const depthHalf = OBSTACLE.DEPTH_HALF;
    const maxFactor = Math.max(...IRIS.LEAF_DEPTH_FACTORS);
    this.setDepthHalf(depthHalf * maxFactor);

    const cx = config.targetX;
    const cy = config.targetY;
    const maxHalf = Math.min(config.openingHalf + IRIS.OPEN_EXTRA, openingLimitInBox(cx, cy));
    const want = Math.min(config.openingHalf, maxHalf);
    // Never more travel than the hole has, and never none (the rate divides by it).
    const amplitude = Math.max(
      IRIS.MIN_AMPLITUDE,
      Math.min(lerp(IRIS.AMPLITUDE_START, IRIS.AMPLITUDE_END, config.difficulty), maxHalf),
    );
    const baseHalf = maxHalf - amplitude;
    const edgeSpeed = Math.min(
      oscillationPeakSpeedFor(config.difficulty, config.overdrive) * IRIS.EDGE_SPEED_FACTOR,
      SLOWEST_LATERAL_SPEED * 0.95,
    );
    const rate = edgeSpeed / amplitude;

    // Half-extent tau seconds after the crossing: base + amp * cos(rate*tau - delta).
    // It stays >= `want` across the window while |delta| <= window.
    const ratio = (want - baseHalf) / amplitude;
    const window =
      ratio >= 1 ? 0 : Math.max(0, Math.acos(Math.max(-1, ratio)) - rate * GENERATION.TIMING_WINDOW);
    const deltaX = rng.range(-1, 1) * window * IRIS.PHASE_USE;
    const deltaY = rng.range(-1, 1) * window * IRIS.PHASE_USE;

    this.holeX = cx;
    this.holeY = cy;
    this.baseHalf = baseHalf;
    this.amplitude = amplitude;
    this.frequency = rate / (Math.PI * 2);
    // sin(rate*tCross + phase) = cos(delta)  <=>  phase = pi/2 - delta - rate*tCross.
    this.phaseX = Math.PI / 2 - deltaX - rate * config.tCross;
    this.phaseY = Math.PI / 2 - deltaY - rate * config.tCross;

    // Each leaf reaches past the widest wall by its full travel.
    const extent = FRAME_OUTER + amplitude;
    const reach = maxHalf + IRIS.LEAF_EDGE;
    addHousing(this.bodies[HOUSING]!.parts, depthHalf);
    this.buildLeaf(LEFT, -1, 0, this.phaseX, extent, reach, depthHalf * IRIS.LEAF_DEPTH_FACTORS[0]!);
    this.buildLeaf(RIGHT, 1, 0, this.phaseX, extent, reach, depthHalf * IRIS.LEAF_DEPTH_FACTORS[1]!);
    this.buildLeaf(BOTTOM, 0, -1, this.phaseY, extent, reach, depthHalf * IRIS.LEAF_DEPTH_FACTORS[2]!);
    this.buildLeaf(TOP, 0, 1, this.phaseY, extent, reach, depthHalf * IRIS.LEAF_DEPTH_FACTORS[3]!);

    this.plannedHalf = want;
  }

  /**
   * One leaf: a panel from the wall to the hole's resting edge, moving outward
   * along (dirX, dirY) as the hole opens. Its inner edge carries a glowing strip
   * and a hazard band across the hole's span. No two boxes of a leaf overlap.
   */
  private buildLeaf(
    index: number,
    dirX: number,
    dirY: number,
    phase: number,
    extent: number,
    reach: number,
    depthHalf: number,
  ): void {
    const body = this.bodies[index]!;
    body.oscAxisX = dirX;
    body.oscAxisY = dirY;
    body.oscAmplitude = this.amplitude;
    body.oscFrequency = this.frequency;
    body.oscPhase = phase;

    const horizontal = dirX !== 0;
    const sign = horizontal ? dirX : dirY;
    // Along the leaf's travel axis: from the hole's resting edge out to the wall.
    const centre = horizontal ? this.holeX : this.holeY;
    const across = horizontal ? this.holeY : this.holeX;
    const edge = centre + sign * this.baseHalf;
    const far = sign * extent;
    const stripInner = edge + sign * IRIS.LEAF_EDGE;
    const bandInner = stripInner + sign * IRIS.LEAF_BAND;

    const box = (u0: number, u1: number, v0: number, v1: number, role: PartRole): void => {
      const uc = (u0 + u1) / 2;
      const vc = (v0 + v1) / 2;
      const hu = Math.abs(u1 - u0) / 2;
      const hv = (v1 - v0) / 2;
      if (horizontal) addBox(body.parts, uc, vc, 0, hu, hv, depthHalf, false, role);
      else addBox(body.parts, vc, uc, 0, hv, hu, depthHalf, false, role);
    };

    // The main panel, full height of the slab, then the hazard band and the
    // glowing edge across the hole's span, with plain plate either side.
    box(bandInner, far, -extent, extent, 'primary');
    box(stripInner, bandInner, across - reach, across + reach, 'hazard');
    box(edge, stripInner, across - reach, across + reach, 'accent');
    box(edge, bandInner, across + reach, extent, 'primary');
    box(edge, bandInner, -extent, across - reach, 'primary');
  }

  /** The hole at time `t`. Its size changes; its centre does not. */
  override getOpenings(t: number): Opening[] {
    const sx = Math.sin(Math.PI * 2 * this.frequency * t + this.phaseX);
    const sy = Math.sin(Math.PI * 2 * this.frequency * t + this.phaseY);
    return [
      {
        cx: this.holeX,
        cy: this.holeY,
        hx: Math.max(0, this.baseHalf + this.amplitude * sx),
        hy: Math.max(0, this.baseHalf + this.amplitude * sy),
        shape: 'rect',
      },
    ];
  }
}
