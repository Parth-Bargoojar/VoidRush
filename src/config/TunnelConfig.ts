/**
 * VOIDRUSH — procedural tunnel variation.
 *
 * The tunnel is a round tube of voxel blocks that breathes: its wall swells
 * outward and settles back in a slow wave that runs down the tube.
 *
 * [PRD 6] It varies in radius, surface (smooth or irregular), rotation of its
 * wall markings about the forward axis, voxel layout, wall pattern and light
 * position. [PRD 16 / 17] The radius follows difficulty: a roomy tube in
 * INTRO tightening as the run intensifies, with shape variation introduced in
 * the INTENSE phase.
 *
 * The tunnel is decorative and never collidable, and the player's clamp box
 * does not change with it. The box is square, so the tube's inner face is kept
 * beyond the box's corners: no wall block, at any radius, roll, roughness or
 * breath, can intrude into the area the player can reach. Breathing only ever
 * moves the wall outward from its rest position. That is what keeps the
 * reachability proof independent of the tunnel.
 */

import type { DifficultyTier } from '../types';
import { COLLISION, WORLD } from './GameConfig';
import { frozen } from './frozen';

/** Half-size of the square no wall block may enter: the reachable box plus a hair. */
const SAFE_HALF = WORLD.PLAYER_CLAMP + WORLD.PLAYER_RADIUS + 0.2;

/**
 * Radius of the circle through that square's corners. Every inner face of the
 * round wall stays at least this far from the axis, which clears the square at
 * every angle.
 */
const SAFE_RADIUS = SAFE_HALF * Math.SQRT2;

const ROLL_MAX = (14 * Math.PI) / 180;

/** Extra inward protrusion an irregular surface may add to a block. */
const IRREGULAR_PROTRUSION = 1.2;

/** The narrowest rest radius: a fully protruding smooth-wall block just clears SAFE_RADIUS. */
const RADIUS_MIN = SAFE_RADIUS + WORLD.BLOCK_PROTRUSION + 0.3;
const RADIUS_MAX = 18.2;

/** How far the wall swells outward at the top of a breath. */
const BREATH_AMPLITUDE = 2;

/**
 * The largest rest radius any row can have: the widest keyframe, or the
 * radius the safety guard pushes an irregular row out to, whichever is more.
 */
const RADIUS_CAP = Math.max(
  RADIUS_MAX,
  SAFE_RADIUS + WORLD.BLOCK_PROTRUSION + IRREGULAR_PROTRUSION,
);

export const TUNNEL = frozen({
  SAFE_HALF,
  SAFE_RADIUS,

  /**
   * Profile keyframes are spaced this many segments apart; between keyframes
   * every dimension ramps linearly, so changes are progressive [PRD 6].
   */
  SECTION_SEGMENTS: 3,

  /**
   * [PRD 16 / 17] Rest radius of the tube's inner surface across the run:
   * roomy in INTRO, tightening toward the end of the difficulty ramp. Mirrors
   * the TRD's tunnel-size difficulty output.
   */
  RADIUS_START: 17.4,
  RADIUS_END: 16.8,

  /** [PRD 6] Narrow / standard / wide variants sit this far apart. */
  VARIANT_STEP: 0.8,
  RADIUS_MIN,
  RADIUS_MAX,
  RADIUS_CAP,

  /**
   * Breathing. The wall's offset from its rest radius is
   * `BREATH_AMPLITUDE * (1 - cos(phase)) / 2`, always between 0 and the
   * amplitude, with `phase = 2π t / BREATH_PERIOD + 2π s / BREATH_WAVELENGTH`
   * at run time `t` and distance `s` along the tube. The wave runs toward the
   * player, so the breath quickens as the run speeds up.
   */
  BREATH_AMPLITUDE,
  BREATH_PERIOD: 4,
  BREATH_WAVELENGTH: 400,

  /**
   * Blocks overlap their neighbours round the ring by this fraction even at
   * the top of a breath, so the swollen wall never opens a seam.
   */
  RING_OVERLAP: 0.06,

  /** [PRD 6] Gradual rotation of the wall markings about the forward axis, from INTENSE onward. */
  ROLL_MAX,

  IRREGULAR_PROTRUSION,
  /** Fraction of irregular blocks pushed to full protrusion as pillars. */
  IRREGULAR_PILLAR_CHANCE: 0.08,

  /*
   * Wall rhythm. Rings, ribs and guide-rail dashes all count the same run-wide
   * row number and share a beat of four rows, so the speed markers stay in
   * step when the wall pattern changes between sections.
   */
  /** Rows between accent rings in the RINGS wall pattern: every other beat. */
  RING_INTERVAL: 8,
  /** Rows between structural ribs in the RIBS wall pattern: every beat. */
  RIB_INTERVAL: 4,
  /** Rows in one guide-rail period along the four guide rails. */
  GUIDE_RAIL_PERIOD: 4,
  /** Lit rows at the start of each guide-rail period; the rest are the gap. */
  GUIDE_RAIL_DASH: 3,
  /** Protrusion used between ribs, so the ribs read. */
  RIB_FLAT_PROTRUSION: 0.25,

  /** [PRD 6] Point lights move within this fraction of the tunnel radius. */
  LIGHT_OFFSET_FRACTION: 0.55,

  /**
   * Upper bound on blocks per segment, used to size instance buffers. Tests
   * assert generation never reaches it across seeds and difficulties.
   */
  MAX_BLOCKS_PER_SEGMENT: 1100,

  /**
   * Spinning obstacles carry a static frame starting here. It lies beyond the
   * reachable box plus the widest near-miss threshold, so a player hugging the
   * boundary can never score a near miss off a frame they cannot reach.
   */
  SPIN_FRAME_INNER: WORLD.PLAYER_CLAMP + WORLD.PLAYER_RADIUS + COLLISION.NEAR_MISS_CLOSE + 0.1,
});

/**
 * Obstacles extend to the widest wall the tunnel can present — the widest rest
 * radius at the top of a breath — and half a block into it, so that no section
 * ever shows open air around an obstacle that the player cannot use. Where the
 * tunnel is narrower the excess sits hidden behind the wall blocks.
 */
export const OBSTACLE_FRAME_OUTER =
  TUNNEL.RADIUS_CAP + TUNNEL.BREATH_AMPLITUDE + WORLD.BLOCK_SIZE / 2;

/** Frames sit fractionally proud of the body so overlapping faces never z-fight. */
export const OBSTACLE_FRAME_DEPTH_FACTOR = 1.04;

/** A smooth tube, or one roughened with protruding blocks and pillars. */
export type CrossSection = 'SMOOTH' | 'IRREGULAR';
export type WallPattern = 'SCATTER' | 'RINGS' | 'STRIPES' | 'RIBS';

export const WALL_PATTERNS: ReadonlyArray<WallPattern> = Object.freeze([
  'SCATTER',
  'RINGS',
  'STRIPES',
  'RIBS',
]);

/**
 * [PRD 17] Geometric variation (radius variants, surface, roll) begins with
 * INTENSE, which lists "tunnel variation". Earlier phases keep the roomy smooth
 * tube; voxel layout and wall pattern vary throughout.
 */
export const TIER_ALLOWS_SHAPE_VARIATION: Readonly<Record<DifficultyTier, boolean>> =
  Object.freeze({
    INTRO: false,
    BUILD: false,
    INTENSE: true,
    OVERLOAD: true,
  });

/** Relative weights of the surfaces once variation is allowed. */
export const CROSS_SECTION_WEIGHTS: ReadonlyArray<readonly [CrossSection, number]> =
  Object.freeze([
    ['SMOOTH', 2],
    ['IRREGULAR', 1],
  ] as ReadonlyArray<readonly [CrossSection, number]>);

/**
 * How far the breathing wall stands outward from its rest radius at run time
 * `time` and distance `along` the tube. Always within [0, BREATH_AMPLITUDE].
 * The tunnel shader evaluates the same expression per block; this is the
 * reference the tests hold it to.
 */
export function breathOffset(time: number, along: number): number {
  const phase =
    (Math.PI * 2 * time) / TUNNEL.BREATH_PERIOD +
    (Math.PI * 2 * along) / TUNNEL.BREATH_WAVELENGTH;
  return (TUNNEL.BREATH_AMPLITUDE * (1 - Math.cos(phase))) / 2;
}
