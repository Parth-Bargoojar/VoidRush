/**
 * VOIDRUSH — procedural tunnel variation.
 *
 * The tunnel is a round, riveted hull that breathes: its wall swells outward
 * and settles back in a slow wave that runs down the tube. Structural ribs,
 * glowing light rings, light rails and pipes stand proud of the hull, with
 * scattered machinery between them.
 *
 * [PRD 6] It varies in radius, surface (smooth or irregular), rotation of its
 * rails about the forward axis, wall pattern and machinery layout.
 * [PRD 16 / 17] The radius follows difficulty: a roomy tube in INTRO tightening
 * as the run intensifies, with shape variation introduced in INTENSE.
 *
 * The tunnel is decorative and never collidable, and the player's clamp box
 * does not change with it. The box is square, so the tube's inner face is kept
 * beyond the box's corners: nothing on the wall, at any radius, roll, roughness
 * or breath, can intrude into the area the player can reach. Breathing only ever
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

/** Extra inward protrusion an irregular surface may add. */
const IRREGULAR_PROTRUSION = 1.2;

/** The narrowest rest radius: a fully protruding smooth-wall fixture just clears SAFE_RADIUS. */
const RADIUS_MIN = SAFE_RADIUS + WORLD.WALL_PROTRUSION + 0.3;
const RADIUS_MAX = 18.2;

/** How far the wall swells outward at the top of a breath. */
const BREATH_AMPLITUDE = 2;

/**
 * The largest rest radius any row can have: the widest keyframe, or the
 * radius the safety guard pushes an irregular row out to, whichever is more.
 */
const RADIUS_CAP = Math.max(
  RADIUS_MAX,
  SAFE_RADIUS + WORLD.WALL_PROTRUSION + IRREGULAR_PROTRUSION,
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

  /** [PRD 6] Gradual rotation of the wall's rails about the forward axis, from INTENSE onward. */
  ROLL_MAX,

  IRREGULAR_PROTRUSION,

  /*
   * Wall rhythm. Everything repeats on the segment length, so ribs, rings and
   * rail dashes stay in step however sections change.
   */
  /** Distance between light rings. At top speed they pass under 3 per second. */
  LIGHT_PITCH: WORLD.SEGMENT_LENGTH,
  /** Where along a segment its light ring sits. */
  LIGHT_PHASE: WORLD.SEGMENT_LENGTH / 2,
  /** Distance between structural ribs; the light ring takes one rib's place. */
  RIB_PITCH: WORLD.SEGMENT_LENGTH / 3,
  /** Shaders work in run distances wrapped to this many units. */
  WRAP_LENGTH: WORLD.SEGMENT_LENGTH * 64,

  /** How far each fixture stands inward of the hull. None passes WALL_PROTRUSION. */
  RIB_HEIGHT: 0.75,
  COLLAR_HEIGHT: 1.15,
  RAIL_HEIGHT: 0.6,
  PIPE_HEIGHT: 0.75,
  /** Machinery boxes per segment, on a smooth and on a fully irregular wall. */
  FITTINGS_SMOOTH: 14,
  FITTINGS_IRREGULAR: 34,

  /**
   * Inner radius of the fixed round housing that moving obstacles turn or slide
   * behind. Any opening the rules allow fits inside it (the farthest, a minimum
   * opening pushed into a corner of the opening bound, reaches about 11.9), and
   * straight out along either axis it lies beyond near-miss range of the
   * reachable box. Only a player hugging a corner of the box can meet it.
   */
  HOUSING_RADIUS: WORLD.PLAYER_CLAMP + WORLD.PLAYER_RADIUS + COLLISION.NEAR_MISS_CLOSE + 0.7,
});

/**
 * Obstacles extend to the widest wall the tunnel can present — the widest rest
 * radius at the top of a breath — and well into it, so that no section ever
 * shows open air around an obstacle that the player cannot use. Where the
 * tunnel is narrower the excess sits hidden behind the wall.
 */
export const OBSTACLE_FRAME_OUTER =
  TUNNEL.RADIUS_CAP + TUNNEL.BREATH_AMPLITUDE + 1.5;

/** A clean tube, or one crowded with protruding machinery. */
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
 * tube; machinery layout and wall pattern vary throughout.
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
 * The tunnel shader evaluates the same expression per vertex; this is the
 * reference the tests hold it to.
 */
export function breathOffset(time: number, along: number): number {
  const phase =
    (Math.PI * 2 * time) / TUNNEL.BREATH_PERIOD +
    (Math.PI * 2 * along) / TUNNEL.BREATH_WAVELENGTH;
  return (TUNNEL.BREATH_AMPLITUDE * (1 - Math.cos(phase))) / 2;
}
