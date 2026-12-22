/**
 * VOIDRUSH — procedural tunnel wall layout.
 *
 * The hull, its ribs, light rings, rails and pipes are the same in every
 * segment; what makes each one different is its machinery: boxes of plant
 * bolted to the wall between the fixtures. A segment's machinery is a pure
 * function of the run seed, the segment index and the tunnel profile there, so
 * the tunnel is reproducible, non-repeating, and cheap to re-seed when a
 * segment is recycled.
 *
 * Fairness does not depend on any of this. The square the player can reach fits
 * inside a circle of radius SAFE_RADIUS, and `wallRadius` keeps the hull far
 * enough out that nothing standing on it can cross that circle. The test suite
 * asserts it across seeds and phases. Breathing (applied in the tunnel shader)
 * only moves the wall further out.
 */

import { WORLD } from '../config/GameConfig';
import { TUNNEL } from '../config/TunnelConfig';
import { mulberry32 } from '../utils/Random';
import { TunnelProfile, createTunnelShape, type TunnelShape } from './TunnelProfile';

/** One box of machinery on the tunnel wall. */
export interface TunnelFitting {
  /** Angle about the forward axis, in radians, before breathing. */
  angle: number;
  /** Distance along the segment from its origin to the box's centre. */
  along: number;
  /** Rest radius of the hull where the box stands. */
  radius: number;
  /** How far the box's inner face stands inward of the hull. */
  height: number;
  /** Half-extents round the ring and along the tube. */
  halfWidth: number;
  halfLength: number;
  /** Per-box random value, for texture variety. */
  tint: number;
}

export type TunnelPattern = TunnelFitting[];

/** Instance capacity per segment. Generation never exceeds it. */
export const FITTINGS_PER_SEGMENT = TUNNEL.FITTINGS_IRREGULAR;

/** Everything keeps this far from a rib, ring or rail. */
const CLEARANCE = 0.4;
/** Half-widths of what the machinery keeps clear of. */
const RIB_HALF = 1;
const COLLAR_HALF = 1.8;
const RAIL_HALF = 1.3;
const PIPE_HALF = 1.6;

/**
 * Rest radius of the hull for a profile shape. Safety guard: however the
 * profile asks the wall to be shaped, nothing standing on it may come nearer
 * the axis than the corners of the reachable box.
 */
export function wallRadius(shape: TunnelShape): number {
  return Math.max(
    shape.radius,
    TUNNEL.SAFE_RADIUS + WORLD.WALL_PROTRUSION + shape.roughness,
  );
}

/** Nearest any part of a fitting comes to the tunnel's axis, at rest. */
export function fittingInnerRadius(fitting: TunnelFitting): number {
  return fitting.radius - fitting.height;
}

/** Profile used when a caller has no tunnel of its own, e.g. a unit test. */
const DEFAULT_PROFILE = new TunnelProfile();
const SCRATCH_SHAPE: TunnelShape = createTunnelShape();

/**
 * Builds the machinery for segment `index`. `zeroDistance` is the run distance
 * at which the segment's origin reaches the player; segments are laid end to
 * end from -1, so it follows from the index unless the caller says otherwise.
 */
export function generateSegmentPattern(
  seed: number,
  index: number,
  out: TunnelPattern,
  profile?: TunnelProfile,
  zeroDistance: number = (index - 1) * WORLD.SEGMENT_LENGTH,
): TunnelPattern {
  out.length = 0;
  let source = profile;
  if (!source) {
    source = DEFAULT_PROFILE;
    if (source.currentSeed !== seed >>> 0 || source.isMenu) source.reset(seed);
  }

  // Mixing the index into the seed makes each segment independent, so
  // recycling one never disturbs the others.
  const rng = mulberry32((seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0);

  // Machinery stands in the bays between ribs and between rails and pipes.
  const bays = Math.round(WORLD.SEGMENT_LENGTH / TUNNEL.RIB_PITCH);
  for (let i = 0; i < FITTINGS_PER_SEGMENT; i += 1) {
    // Draws are unconditional so the stream never depends on the shape.
    const rBay = rng();
    const rAlong = rng();
    const rOctant = rng();
    const rAngle = rng();
    const rHeight = rng();
    const rWidth = rng();
    const rLength = rng();
    const tint = rng();

    // Bays run rib to ring or ring to rib: 7.5..22.5, 22.5..37.5, 37.5..52.5.
    const bay = Math.floor(rBay * bays);
    const start = (bay + 0.5) * TUNNEL.RIB_PITCH;
    const startsAtRing = Math.abs(start - TUNNEL.LIGHT_PHASE) < 1e-6;
    const endsAtRing = Math.abs(start + TUNNEL.RIB_PITCH - TUNNEL.LIGHT_PHASE) < 1e-6;
    const low = start + (startsAtRing ? COLLAR_HALF : RIB_HALF) + CLEARANCE;
    const high = start + TUNNEL.RIB_PITCH - (endsAtRing ? COLLAR_HALF : RIB_HALF) - CLEARANCE;
    const halfLength = 0.6 + rLength * rLength * 3.2;
    const along = low + halfLength + rAlong * (high - low - 2 * halfLength);
    if (along >= WORLD.SEGMENT_LENGTH) continue;

    const shape = source.sample(zeroDistance + along, SCRATCH_SHAPE);
    const irregular = shape.roughness / TUNNEL.IRREGULAR_PROTRUSION;
    const count =
      TUNNEL.FITTINGS_SMOOTH + (TUNNEL.FITTINGS_IRREGULAR - TUNNEL.FITTINGS_SMOOTH) * irregular;
    if (i >= count) continue;

    const radius = wallRadius(shape);
    const halfWidth = 0.5 + rWidth * 1.7;
    // An octant lies between a pipe run (on an axis) and a rail (on a diagonal).
    const octant = Math.floor(rOctant * 8);
    const pipeFirst = octant % 2 === 0;
    const from = ((pipeFirst ? PIPE_HALF : RAIL_HALF) + CLEARANCE + halfWidth) / radius;
    const to = Math.PI / 4 - ((pipeFirst ? RAIL_HALF : PIPE_HALF) + CLEARANCE + halfWidth) / radius;
    const angle = shape.roll + (octant * Math.PI) / 4 + from + rAngle * (to - from);

    const limit = WORLD.WALL_PROTRUSION + shape.roughness;
    const height = 0.35 + rHeight * (limit - 0.35);
    out.push({ angle, along, radius, height, halfWidth, halfLength, tint });
  }
  return out;
}

/**
 * A cheap order-sensitive digest of a segment pattern. Tests use it to prove
 * the tunnel does not visibly repeat within a three-minute run.
 */
export function hashPattern(pattern: TunnelPattern): number {
  let h = 2166136261 >>> 0;
  for (const fitting of pattern) {
    for (const value of [fitting.angle, fitting.along, fitting.height]) {
      h ^= Math.round(value * 1000) | 0;
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h >>> 0;
}
