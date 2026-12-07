/**
 * VOIDRUSH — tuning for the second wave of obstacle archetypes.
 *
 * Orbit Gate, Feint Gate, Split Gate, Iris, Pendulum and Serpent each test a
 * skill the first ten archetypes did not: two-axis tracking, not committing
 * early, risk versus reward, size timing, reading a swing, and steering inside
 * a body.
 *
 * Every value here is bounded by the same fairness rules as the rest of the
 * game: openings are proven by the reachability validator, motion is a closed
 * function of time, and nothing the player must follow moves faster than the
 * slowest sensitivity setting allows (MOVEMENT.MAX_LATERAL_SPEED x
 * SENSITIVITY_MIN = 8.4 u/s).
 */

import { frozen } from './frozen';
import { GENERATION, MOVEMENT, WORLD } from './GameConfig';
import { DIFFICULTY } from './DifficultyConfig';

/** Top lateral speed at the lowest sensitivity setting. */
export const SLOWEST_LATERAL_SPEED = MOVEMENT.MAX_LATERAL_SPEED * MOVEMENT.SENSITIVITY_MIN;

/**
 * The largest opening half-extent the validator can ever demand
 * (`minimumOpening` at the loosest reach margin). Regions that a safe fallback
 * may have to cover are kept this far inside the opening bound.
 */
export const LARGEST_REQUIRED_OPENING = Math.max(
  WORLD.PLAYER_RADIUS + DIFFICULTY.REACH_MARGIN_START,
  GENERATION.ABSOLUTE_MIN_OPENING,
);

/**
 * Orbit Gate: a gate whose opening travels round a circle instead of sliding
 * on one axis, so the player tracks it on both axes at once.
 */
export const ORBIT = frozen({
  /** Orbit radius across the difficulty range. */
  RADIUS_START: 2,
  RADIUS_END: 4.5,
  /**
   * The opening crosses at the orbit point facing the target's own bearing,
   * jittered by up to this angle. Facing outward keeps the orbit centre near
   * the middle of the tunnel, so the opening never wanders into the walls.
   */
  BEARING_JITTER: Math.PI / 4,
});

/**
 * Feint Gate: two identical-looking holes. A shutter slides over the decoy
 * well before the player arrives, always early enough that a player who
 * committed to it can still reach the real one.
 */
export const FEINT = frozen({
  /** Solid wall between the two holes. Wider than both emissive lips. */
  WALL: 1.6,
  /** A decoy smaller than this would not read as a way through. */
  DECOY_MIN_HALF: 1.6,
  /** How far the shutter overlaps the decoy's edge once closed. */
  SHUTTER_OVERLAP: 0.45,
  /** Duration of the shutter's slide. */
  CLOSE_SECONDS: 0.4,
  /** Time allowed to notice the shutter before the player starts moving. */
  REACTION_SECONDS: 0.35,
  /** The shutter sits this fraction proud of the slab so faces never z-fight. */
  DEPTH_FACTOR: 1.06,
});

/**
 * Split Gate: a safe hole and, beside it, a narrow thread slot. The slot is
 * passable but tighter than anything the generator would ever ask for, and
 * threading it pays a bonus.
 */
export const SPLIT = frozen({
  /** Clearance on each side of the player in the thread slot. */
  THREAD_CLEARANCE: 0.6,
  /** Solid wall between the holes. Wider than both emissive lips. */
  WALL: 1.6,
});

/** Half-extent of a split gate's thread slot. */
export const SPLIT_THREAD_HALF = WORLD.PLAYER_RADIUS + SPLIT.THREAD_CLEARANCE;

/**
 * Iris: four leaves that open and close around a fixed hole. Width and height
 * breathe on independent phases, so the shape at the crossing varies.
 */
export const IRIS = frozen({
  /** The hole opens up to this much wider than the generator asked for. */
  OPEN_EXTRA: 1.4,
  /** Leaf travel across the difficulty range. */
  AMPLITUDE_START: 1.6,
  AMPLITUDE_END: 3,
  /** Floor on leaf travel. */
  MIN_AMPLITUDE: 0.1,
  /** Leaf edges move this much faster than a moving gate's opening would. */
  EDGE_SPEED_FACTOR: 1.3,
  /** Width of the emissive strip along each leaf's inner edge. */
  LEAF_EDGE: 0.6,
  /** Fraction of the safe phase window actually used, so no crossing sits on the limit. */
  PHASE_USE: 0.8,
  /** Depth factors for the four leaves, so overlapping leaves never z-fight. */
  LEAF_DEPTH_FACTORS: Object.freeze([1, 1.02, 1.04, 1.06]),
});

/**
 * Pendulum: a heavy bob on an arm swinging across a wide window. At the
 * crossing it is guaranteed to be on one side, leaving the other half clear.
 */
export const PENDULUM = frozen({
  /** Clear gap between the pivot line and the free half of the window. */
  CLEARANCE: 0.4,
  ARM_HALF: 0.6,
  BOB_HALF: 1.5,
  /** Static housing the arm hangs from, embedded in the frame. */
  HUB_HALF: 1.1,
  /** Largest swing either side of hanging straight, in radians. */
  MAX_SWING: 0.75,
  /** The arm is never shorter than this. */
  MIN_ARM: 5,
  /** Room left beyond the bob at the bottom of its swing. */
  BOB_ROOM: 0.5,
  /** Bounds on the half-width of the free half. */
  MIN_FREE_HALF: LARGEST_REQUIRED_OPENING + 0.2,
  MAX_FREE_HALF: 3.4,
  /** The whole window stays inside this square, clear of the tunnel walls. */
  WINDOW_LIMIT: WORLD.PLAYER_CLAMP + WORLD.PLAYER_RADIUS + 0.9,
  /** Swing period across the difficulty range, in seconds. */
  PERIOD_START: 2.6,
  PERIOD_END: 1.8,
  /** Extra clearance demanded between the bob and the free half. */
  SWING_MARGIN: 0.25,
  /** Fraction of the safe phase window actually used. */
  PHASE_USE: 0.8,
  /** Depth factor for the swinging body, so it never z-fights the frame. */
  DEPTH_FACTOR: 1.06,
});

/**
 * Serpent: a long block with a bore that drifts sideways along its length. The
 * player has to slide with it while inside. Each section is a full slab, so the
 * block reaches the widest tunnel wall like every other body.
 *
 * The tube is sized by what the drift must achieve, not by a fixed length: the
 * bore drifts further than any straight line through both its mouth and its
 * exit could absorb, at a lateral speed the slowest setting can follow, and the
 * tube is as long as that takes at the current forward speed.
 */
export const SERPENT = frozen({
  /** Half-depth of one section. Equal to the collision-safety floor. */
  SECTION_DEPTH_HALF: WORLD.MIN_PART_DEPTH / 2,
  /** A tube that would need more sections than this is not built. */
  SECTIONS_MAX: 31,
  /** Straight sections at the mouth and at the exit. */
  ENTRY_STRAIGHT: 2,
  EXIT_STRAIGHT: 2,
  /**
   * Bore half-extent across the difficulty range: roomy enough to steer in
   * without scraping, with the drift still asking for real tracking.
   */
  BORE_START: 3.3,
  BORE_END: LARGEST_REQUIRED_OPENING + 0.7,
  /**
   * How much further the bore drifts than a straight line could absorb. A line
   * fits through mouth and exit while the drift is at most 2 (bore - radius).
   */
  DRIFT_BEYOND: 0.6,
  /**
   * Lateral drift speed of the bore across the difficulty range. Well under the
   * slowest setting's top speed, so the lag of a following player stays small.
   */
  DRIFT_SPEED_START: 5,
  DRIFT_SPEED_END: 6.5,
  /** Every this-many sections the bore gets an emissive rib. */
  RIB_EVERY: 2,
  /**
   * The proof flies a reference pilot through the bore using digital input
   * only, the strictest control scheme. It aims this far ahead in time…
   */
  PILOT_LOOKAHEAD: MOVEMENT.TAU,
  /** …ignores errors smaller than this… */
  PILOT_DEADBAND: 0.12,
  /** …and must keep at least this much clearance beyond the player radius. */
  PROOF_MARGIN: 0.2,
  /** Collision samples per fixed step during the proof. */
  PROOF_SUBSAMPLES: 3,
  /** The proof starts and ends this far beyond the tube's faces, in world units. */
  PROOF_LEAD: 1.5,
});
