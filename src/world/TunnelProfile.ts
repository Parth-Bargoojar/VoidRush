/**
 * VOIDRUSH — the tunnel's shape along the run.
 *
 * [PRD 6] The tube's radius, surface, roll, wall pattern and light placement
 * are defined at keyframes spaced a few segments apart and eased between them,
 * so the tunnel morphs progressively rather than jumping. (Breathing is a
 * separate, purely visual motion on top of this rest shape; see
 * `breathOffset`.)
 *
 * A keyframe is a pure function of the run seed, its index and the difficulty
 * at the distance it sits at. The shape at any distance is therefore
 * reproducible and cheap to re-derive when a segment is recycled, exactly like
 * the block pattern itself.
 */

import {
  CROSS_SECTION_WEIGHTS,
  TIER_ALLOWS_SHAPE_VARIATION,
  TUNNEL,
  WALL_PATTERNS,
  type CrossSection,
  type WallPattern,
} from '../config/TunnelConfig';
import { WORLD } from '../config/GameConfig';
import { DifficultyManager } from '../game/DifficultyManager';
import { clamp, lerp, smoothstep } from '../utils/MathUtils';
import { mulberry32 } from '../utils/Random';
import type { DifficultyTier } from '../types';

/** The tunnel's shape at one point along the run. */
export interface TunnelShape {
  /** Rest radius of the tube's inner surface, before any block protrudes. */
  radius: number;
  /** Rotation of the wall markings (rails, stripes) about the forward axis, in radians. */
  roll: number;
  /** Extra inward protrusion allowed for irregular walls, in world units. */
  roughness: number;
  /** Point-light placement, as fractions of the radius in [-1, 1]. */
  lightX: number;
  lightY: number;
  /** Wall pattern. Changes only at keyframes, which fall on segment boundaries. */
  pattern: WallPattern;
}

interface Keyframe extends TunnelShape {
  crossSection: CrossSection;
}

/** Lights may hang centrally, from the ceiling, over the floor or on a wall. */
const LIGHT_POSITIONS: ReadonlyArray<readonly [number, number]> = Object.freeze([
  [0, 0],
  [0, 1],
  [0, -1],
  [-1, 0],
  [1, 0],
] as ReadonlyArray<readonly [number, number]>);

/** Distance covered by one keyframe interval. */
export const SECTION_LENGTH = TUNNEL.SECTION_SEGMENTS * WORLD.SEGMENT_LENGTH;

/** Salts keep this stream independent of the block and obstacle streams. */
const KEYFRAME_SALT = 0x7a11e5;

function pickVariant(r: number): number {
  // Narrow, standard, wide — standard is twice as likely as either extreme.
  if (r < 0.25) return -1;
  if (r < 0.75) return 0;
  return 1;
}

function pickCrossSection(r: number): CrossSection {
  let total = 0;
  for (const [, weight] of CROSS_SECTION_WEIGHTS) total += weight;
  let roll = r * total;
  for (const [section, weight] of CROSS_SECTION_WEIGHTS) {
    roll -= weight;
    if (roll < 0) return section;
  }
  return CROSS_SECTION_WEIGHTS[CROSS_SECTION_WEIGHTS.length - 1]![0];
}

function createKeyframe(): Keyframe {
  return {
    radius: TUNNEL.RADIUS_START,
    roll: 0,
    roughness: 0,
    lightX: 0,
    lightY: 0,
    pattern: 'SCATTER',
    crossSection: 'SMOOTH',
  };
}

/** Keyframes kept per profile. Sampling only ever needs two adjacent ones. */
const CACHE_SIZE = 4;

export class TunnelProfile {
  private readonly difficulty: DifficultyManager;
  private seed = 1;
  /** Behind the menu the tunnel keeps its opening shape: no run is under way. */
  private menu = false;
  private readonly cache: Keyframe[] = [];
  private readonly cacheKeys: number[] = [];

  constructor(difficulty: DifficultyManager = new DifficultyManager()) {
    this.difficulty = difficulty;
    for (let i = 0; i < CACHE_SIZE; i += 1) {
      this.cache.push(createKeyframe());
      this.cacheKeys.push(-1);
    }
  }

  reset(seed: number, menu = false): void {
    this.seed = seed >>> 0;
    this.menu = menu;
    this.cacheKeys.fill(-1);
  }

  get currentSeed(): number {
    return this.seed;
  }

  get isMenu(): boolean {
    return this.menu;
  }

  /** The keyframe at index `k`, which sits at distance `k * SECTION_LENGTH`. */
  keyframe(k: number): Readonly<Keyframe> {
    const index = Math.max(0, Math.floor(k));
    const slot = index % CACHE_SIZE;
    const cached = this.cache[slot]!;
    if (this.cacheKeys[slot] === index) return cached;
    this.computeKeyframe(index, cached);
    this.cacheKeys[slot] = index;
    return cached;
  }

  private computeKeyframe(k: number, out: Keyframe): void {
    const rng = mulberry32((this.seed ^ Math.imul(k + 1, 0x85ebca6b) ^ KEYFRAME_SALT) >>> 0);
    // Every draw happens unconditionally, so the stream does not shift when a
    // phase boundary changes which of them are used.
    const rRadius = rng();
    const rSection = rng();
    const rRoll = rng();
    const rLight = rng();
    const rPattern = rng();

    let base: number = TUNNEL.RADIUS_START;
    let tier: DifficultyTier = 'INTRO';
    if (!this.menu) {
      const time = this.difficulty.timeAtDistance(k * SECTION_LENGTH);
      base = lerp(TUNNEL.RADIUS_START, TUNNEL.RADIUS_END, this.difficulty.normalised(time));
      tier = this.difficulty.tierAt(time);
    }

    const light = LIGHT_POSITIONS[Math.floor(rLight * LIGHT_POSITIONS.length)] ?? LIGHT_POSITIONS[0]!;
    out.lightX = light[0];
    out.lightY = light[1];
    out.pattern = WALL_PATTERNS[Math.floor(rPattern * WALL_PATTERNS.length)] ?? 'SCATTER';

    if (!TIER_ALLOWS_SHAPE_VARIATION[tier]) {
      // [PRD 17] INTRO and BUILD: the roomy smooth tube, no roll.
      out.radius = base;
      out.crossSection = 'SMOOTH';
      out.roughness = 0;
      out.roll = 0;
      return;
    }

    out.radius = clamp(
      base + pickVariant(rRadius) * TUNNEL.VARIANT_STEP,
      TUNNEL.RADIUS_MIN,
      TUNNEL.RADIUS_MAX,
    );
    out.crossSection = pickCrossSection(rSection);
    out.roughness = out.crossSection === 'IRREGULAR' ? TUNNEL.IRREGULAR_PROTRUSION : 0;
    // A circle looks the same at any roll, so roll costs no clearance: it only
    // twists the rails and stripes into a slow spiral.
    out.roll = (rRoll * 2 - 1) * TUNNEL.ROLL_MAX;
  }

  /**
   * The tunnel's shape at run distance `distance`, eased between the two
   * keyframes that bracket it. Writes into `out` and allocates nothing.
   */
  sample(distance: number, out: TunnelShape): TunnelShape {
    const position = Math.max(0, distance) / SECTION_LENGTH;
    const k = Math.floor(position);
    const t = smoothstep(position - k);
    const a = this.keyframe(k);
    const b = this.keyframe(k + 1);

    out.radius = lerp(a.radius, b.radius, t);
    out.roll = lerp(a.roll, b.roll, t);
    out.roughness = lerp(a.roughness, b.roughness, t);
    out.lightX = lerp(a.lightX, b.lightX, t);
    out.lightY = lerp(a.lightY, b.lightY, t);
    out.pattern = a.pattern;
    return out;
  }
}

export function createTunnelShape(): TunnelShape {
  return {
    radius: TUNNEL.RADIUS_START,
    roll: 0,
    roughness: 0,
    lightX: 0,
    lightY: 0,
    pattern: 'SCATTER',
  };
}
