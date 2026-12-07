/**
 * VOIDRUSH — procedural tunnel wall geometry.
 *
 * A segment's blocks are a pure function of the run seed, the segment index
 * and the tunnel profile at that distance, so the tunnel is reproducible,
 * non-repeating, and cheap to re-seed when a segment is recycled.
 *
 * [PRD 6] Each row is a ring of blocks round the tube, each turned to face the
 * axis, following the profile's radius, roll and surface: smooth or irregular
 * (rough, pillared). The wall pattern — scattered lights, light rings,
 * longitudinal stripes or structural ribs — changes between sections. Under
 * every pattern four dashed accent guide rails run along the tube on the
 * diagonals, which make its roll and twist readable at speed.
 *
 * Fairness does not depend on any of this. The square the player can reach
 * fits inside a circle of radius SAFE_RADIUS, and every block's inner face is
 * kept at least that far from the axis, so no block can touch the square at
 * any angle. The test suite asserts it across seeds and phases. Breathing
 * (applied in the tunnel shader) only moves blocks further out.
 */

import { WORLD } from '../config/GameConfig';
import { TUNNEL } from '../config/TunnelConfig';
import { VISUAL } from '../config/VisualConfig';
import { mulberry32 } from '../utils/Random';
import { TunnelProfile, createTunnelShape, type TunnelShape } from './TunnelProfile';

/** One voxel block on a tunnel wall. */
export interface TunnelBlock {
  x: number;
  y: number;
  /** Z offset within the segment, measured from the segment origin. */
  z: number;
  /** Half-extent of the cube. Protrusion is expressed through x/y, not size. */
  depth: number;
  /** True for emissive accent blocks. */
  accent: boolean;
  /** Which eighth of the ring the block sits in, 0-7. Used for shading variety. */
  wall: number;
  /** Rotation about the forward axis, in radians. */
  rot: number;
}

export type TunnelPattern = TunnelBlock[];

const ROWS = Math.ceil(WORLD.SEGMENT_LENGTH / WORLD.BLOCK_SIZE);
const HALF_BLOCK = WORLD.BLOCK_SIZE / 2;

/** Instance capacity per segment. Generation never exceeds it. */
export const BLOCKS_PER_SEGMENT = TUNNEL.MAX_BLOCKS_PER_SEGMENT;

/**
 * Blocks in a ring whose rest radius is `radius`. Enough that neighbours still
 * overlap with the wall swollen to the top of a breath, so the tube never shows
 * a seam, and a multiple of eight so the rails and stripes land exactly on the
 * diagonals and the axes.
 */
export function ringBlockCount(radius: number): number {
  const reach = radius + TUNNEL.BREATH_AMPLITUDE;
  const halfFace = HALF_BLOCK * (1 - TUNNEL.RING_OVERLAP);
  const needed = Math.ceil(Math.PI / Math.atan(halfFace / reach));
  return Math.ceil(needed / 8) * 8;
}

/**
 * Separation between a block and the square |x|, |y| <= `half` in the XY
 * plane, by the separating-axis theorem over both squares' axes. Positive
 * means clear; negative means they overlap.
 */
export function blockSeparation(block: TunnelBlock, half: number): number {
  const c = Math.cos(block.rot);
  const s = Math.sin(block.rot);
  const h = block.depth;
  // The block's extent projected onto a world axis.
  const blockRadius = h * (Math.abs(c) + Math.abs(s));
  let best = Math.max(
    Math.abs(block.x) - blockRadius - half,
    Math.abs(block.y) - blockRadius - half,
  );
  // The safe square projected onto the block's own axes.
  const squareRadius = half * (Math.abs(c) + Math.abs(s));
  const u = block.x * c + block.y * s;
  const v = -block.x * s + block.y * c;
  best = Math.max(best, Math.abs(u) - h - squareRadius, Math.abs(v) - h - squareRadius);
  return best;
}

/** Profile used when a caller has no tunnel of its own, e.g. a unit test. */
const DEFAULT_PROFILE = new TunnelProfile();
const SCRATCH_SHAPE: TunnelShape = createTunnelShape();

/**
 * Builds the pattern for segment `index`. Blocks protrude inward by a seeded
 * amount, and some are accent blocks whose emissive colour sells depth and
 * speed.
 *
 * `zeroDistance` is the run distance at which the segment's origin reaches the
 * player; segments are laid end to end from -1, so it follows from the index
 * unless the caller says otherwise.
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

  for (let row = 0; row < ROWS; row += 1) {
    const offsetInSegment = row * WORLD.BLOCK_SIZE + HALF_BLOCK;
    const z = -offsetInSegment;
    const shape = source.sample(zeroDistance + offsetInSegment, SCRATCH_SHAPE);
    // Rows are numbered along the whole run, so ring and rib spacing carries
    // across segment boundaries unbroken.
    const globalRow = Math.round((zeroDistance + offsetInSegment - HALF_BLOCK) / WORLD.BLOCK_SIZE);
    buildRow(out, rng, shape, z, globalRow);
  }
  return out;
}

/** Appends one ring of blocks at depth `z`. */
function buildRow(
  out: TunnelPattern,
  rng: () => number,
  shape: TunnelShape,
  z: number,
  globalRow: number,
): void {
  const maxProtrusion = WORLD.BLOCK_PROTRUSION + shape.roughness;

  // Safety guard: however the profile asks the row to be shaped, no inner face
  // may come nearer the axis than the corners of the reachable box.
  const radius = Math.max(shape.radius, TUNNEL.SAFE_RADIUS + maxProtrusion);
  const count = ringBlockCount(radius);
  const step = (Math.PI * 2) / count;
  // Rails run on the four diagonals and stripes on the four axes, before roll.
  const railEvery = count / 4;
  const railOffset = count / 8;

  const pattern = shape.pattern;
  const isRibRow = pattern === 'RIBS' && globalRow % TUNNEL.RIB_INTERVAL === 0;
  const isRingRow = pattern === 'RINGS' && globalRow % TUNNEL.RING_INTERVAL === 0;
  // Negative rows (behind the run start) still dash in phase.
  const railPhase =
    ((globalRow % TUNNEL.GUIDE_RAIL_PERIOD) + TUNNEL.GUIDE_RAIL_PERIOD) % TUNNEL.GUIDE_RAIL_PERIOD;
  const isRailRow = railPhase < TUNNEL.GUIDE_RAIL_DASH;

  for (let j = 0; j < count; j += 1) {
    // Draws are unconditional so the stream never depends on the pattern.
    const rProtrusion = rng();
    const rAccent = rng();
    const rPillar = rng();

    // Rail blocks are held nearly flush, so each rail runs as a clean line.
    const isRail = (j - railOffset) % railEvery === 0;
    const isStripe = j % railEvery === 0;
    let protrusion = rProtrusion * maxProtrusion;
    if (shape.roughness > 0 && rPillar < TUNNEL.IRREGULAR_PILLAR_CHANCE) {
      protrusion = maxProtrusion;
    }
    if (pattern === 'RIBS') {
      protrusion = isRibRow ? maxProtrusion : Math.min(protrusion, TUNNEL.RIB_FLAT_PROTRUSION);
    }
    if (isRail && !isRibRow) protrusion = Math.min(protrusion, TUNNEL.RIB_FLAT_PROTRUSION);

    let accent: boolean;
    switch (pattern) {
      case 'RINGS':
        accent = isRingRow;
        break;
      case 'STRIPES':
        accent = isStripe;
        break;
      case 'RIBS':
        accent = isRibRow && rAccent < 0.35;
        break;
      default:
        accent = rAccent < VISUAL.ACCENT_BLOCK_FRACTION;
        break;
    }
    if (isRail && isRailRow) accent = true;

    // The block's inner face sits at `radius - protrusion`, facing the axis.
    const angle = shape.roll + step * j;
    const centre = radius - protrusion + HALF_BLOCK;
    const sector = Math.floor((j * 8) / count);
    pushBlock(out, Math.cos(angle) * centre, Math.sin(angle) * centre, z, accent, sector, angle);
  }
}

function pushBlock(
  out: TunnelPattern,
  x: number,
  y: number,
  z: number,
  accent: boolean,
  wall: number,
  rot: number,
): void {
  // A hard ceiling so a profile can never overrun the instance buffers.
  if (out.length >= BLOCKS_PER_SEGMENT) return;
  out.push({ x, y, z, depth: HALF_BLOCK, accent, wall, rot });
}

/**
 * A cheap order-sensitive digest of a segment pattern. Tests use it to prove
 * the tunnel does not visibly repeat within a three-minute run.
 */
export function hashPattern(pattern: TunnelPattern): number {
  let h = 2166136261 >>> 0;
  for (const block of pattern) {
    // Protrusion lives in the block's position, so that is what varies.
    h ^= Math.round(block.x * 1000) | 0;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= Math.round(block.y * 1000) | 0;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= (block.accent ? 7919 : 0) + block.wall;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
