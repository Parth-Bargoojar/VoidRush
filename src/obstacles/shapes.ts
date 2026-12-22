/**
 * VOIDRUSH — obstacle shape builders.
 *
 * Every obstacle is assembled from two solids: an oriented box and a flat ring
 * (a disc when its inner radius is zero). The same part list drives collision
 * and rendering, so a solid that is visible but not collidable cannot exist by
 * construction, and what looks round or straight really is.
 *
 * Coverage rules that keep generation fair:
 *  - A body must block every position in the player clamp box except its
 *    declared openings.
 *  - [PRD 6] Every body also reaches OBSTACLE_FRAME_OUTER, the widest wall the
 *    round tunnel can present, so a wide section never shows open air around
 *    an obstacle. The excess sits hidden behind the tunnel wall.
 *
 * Layering: a body is a plate with trim laid over it. Each trim layer stands
 * proud of the one below by its own depth factor (`TRIM`), so no two faces ever
 * share a plane, and all trim lies over solid plate, so it never narrows an
 * opening.
 */

import { GENERATION, WORLD } from '../config/GameConfig';
import { OBSTACLE_FRAME_OUTER, TUNNEL } from '../config/TunnelConfig';
import type { ObstaclePart, PartRole } from '../types';

/** Half-size of the square a static body must cover to block every position. */
export const COVER_SQUARE = WORLD.PLAYER_CLAMP + WORLD.PLAYER_RADIUS + 0.9;

/**
 * Openings must sit inside the player clamp box, inset by the player radius
 * plus a safety margin, so the whole stated opening is genuinely usable.
 */
export const OPENING_BOUND =
  WORLD.PLAYER_CLAMP - WORLD.PLAYER_RADIUS - GENERATION.OPENING_INSET;

/** Largest opening half-extent that still fits inside the bound at (cx, cy). */
export function openingLimitInBox(cx: number, cy: number): number {
  return Math.min(OPENING_BOUND - Math.abs(cx), OPENING_BOUND - Math.abs(cy));
}

/** The smallest opening the fairness rules will ever accept. */
export function minimumOpening(reachMargin: number): number {
  return Math.max(
    WORLD.PLAYER_RADIUS + reachMargin,
    GENERATION.ABSOLUTE_MIN_OPENING,
  );
}

/** Radius a spinning body reaches: tucked under the edge of its housing. */
export const COVER_DISC = TUNNEL.HOUSING_RADIUS + 1;

/** Radius (or half-size) every obstacle body extends to. */
export const FRAME_OUTER = OBSTACLE_FRAME_OUTER;

/** Width of the glowing lip around an opening. */
export const LIP = 0.34;
/** Width of the hazard-striped band outside the lip. */
const BAND = 1.1;
/** Width of the machined bezel outside a round opening's band. */
const BEZEL = 0.45;

/** Depth factor of each trim layer relative to the plate it is laid over. */
export const TRIM = Object.freeze({
  BRACE: 1.06,
  BAND: 1.1,
  LIP: 1.14,
  BRACKET: 1.18,
  HOUSING: 1.32,
});

/** Half-width of the braces that run from an opening out to the wall. */
const BRACE_HALF = 0.55;

export function addBox(
  parts: ObstaclePart[],
  ox: number,
  oy: number,
  oz: number,
  hx: number,
  hy: number,
  hz: number,
  spins: boolean,
  role: PartRole,
  rot = 0,
): void {
  if (hx <= 0 || hy <= 0 || hz <= 0) return;
  parts.push({
    ring: false,
    inner: 0,
    ox,
    oy,
    oz,
    hx,
    hy,
    hz: Math.max(hz, WORLD.MIN_PART_DEPTH / 2),
    rot,
    spins,
    role,
  });
}

/** A flat ring between two radii; a disc when `inner` is zero. */
export function addRing(
  parts: ObstaclePart[],
  ox: number,
  oy: number,
  oz: number,
  inner: number,
  outer: number,
  hz: number,
  spins: boolean,
  role: PartRole,
): void {
  if (outer <= Math.max(0, inner) || hz <= 0) return;
  parts.push({
    ring: true,
    inner: Math.max(0, inner),
    ox,
    oy,
    oz,
    hx: outer,
    hy: outer,
    hz: Math.max(hz, WORLD.MIN_PART_DEPTH / 2),
    rot: 0,
    spins,
    role,
  });
}

/** A straight beam from radius `r0` to `r1` along `angle`, seen from (cx, cy). */
export function addBeam(
  parts: ObstaclePart[],
  cx: number,
  cy: number,
  angle: number,
  r0: number,
  r1: number,
  halfWidth: number,
  hz: number,
  spins: boolean,
  role: PartRole,
): void {
  if (r1 <= r0) return;
  const mid = (r0 + r1) / 2;
  addBox(
    parts,
    cx + Math.cos(angle) * mid,
    cy + Math.sin(angle) * mid,
    0,
    (r1 - r0) / 2,
    halfWidth,
    hz,
    spins,
    role,
    angle,
  );
}

/** Four boxes framing a rectangle, `width` wide and starting `gap` outside it. */
function addRectFrame(
  parts: ObstaclePart[],
  x: number,
  y: number,
  hx: number,
  hy: number,
  gap: number,
  width: number,
  hz: number,
  role: PartRole,
): void {
  const w = width / 2;
  const ix = hx + gap;
  const iy = hy + gap;
  addBox(parts, x - ix - w, y, 0, w, iy + width, hz, false, role);
  addBox(parts, x + ix + w, y, 0, w, iy + width, hz, false, role);
  addBox(parts, x, y - iy - w, 0, ix, w, hz, false, role);
  addBox(parts, x, y + iy + w, 0, ix, w, hz, false, role);
}

/**
 * Glowing lip around a rectangular opening so the gap boundary reads at speed.
 * Every box lies outside the opening, which therefore stays exactly as large
 * as declared.
 */
export function addRectLips(
  parts: ObstaclePart[],
  x: number,
  y: number,
  hx: number,
  hy: number,
  depthHalf: number,
  role: PartRole,
): void {
  addRectFrame(parts, x, y, hx, hy, 0, LIP, depthHalf * TRIM.LIP, role);
}

/** Four plates filling the square of half-size `extent` around a rectangle. */
function addPlates(
  parts: ObstaclePart[],
  x: number,
  y: number,
  hx: number,
  hy: number,
  extent: number,
  depthHalf: number,
  role: PartRole,
): void {
  const left = x - hx + extent;
  const right = extent - x - hx;
  const top = extent - y - hy;
  const bottom = y - hy + extent;
  addBox(parts, -extent + left / 2, 0, 0, left / 2, extent, depthHalf, false, role);
  addBox(parts, extent - right / 2, 0, 0, right / 2, extent, depthHalf, false, role);
  addBox(parts, x, extent - top / 2, 0, hx, top / 2, depthHalf, false, role);
  addBox(parts, x, -extent + bottom / 2, 0, hx, bottom / 2, depthHalf, false, role);
}

/**
 * The trim outside a rectangular opening's lip: a hazard band, a bracket on
 * each corner, and a brace running from each corner out to the tunnel wall. The
 * braces converge on the opening, which draws the eye to the way through.
 */
function addRectTrim(
  parts: ObstaclePart[],
  x: number,
  y: number,
  hx: number,
  hy: number,
  depthHalf: number,
): void {
  addRectFrame(parts, x, y, hx, hy, LIP, BAND, depthHalf * TRIM.BAND, 'hazard');
  const bracket = 0.8;
  const reach = 2 * FRAME_OUTER;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const bx = x + sx * (hx + LIP + bracket);
      const by = y + sy * (hy + LIP + bracket);
      const angle = Math.atan2(sy, sx);
      addBeam(parts, bx, by, angle, 0, reach, BRACE_HALF, depthHalf * TRIM.BRACE, false, 'secondary');
      addBox(parts, bx, by, 0, bracket, bracket, depthHalf * TRIM.BRACKET, false, 'secondary');
    }
  }
}

/**
 * A slab spanning `extent` in both axes with a rectangular hole cut out of it.
 * The hole is exactly the size requested.
 */
export function addSlabWithRectHole(
  parts: ObstaclePart[],
  holeX: number,
  holeY: number,
  holeHX: number,
  holeHY: number,
  extent: number,
  depthHalf: number,
  role: PartRole,
  lipRole: PartRole = 'accent',
): void {
  addPlates(parts, holeX, holeY, holeHX + LIP, holeHY + LIP, extent, depthHalf, role);
  addRectLips(parts, holeX, holeY, holeHX, holeHY, depthHalf, lipRole);
  addRectTrim(parts, holeX, holeY, holeHX, holeHY, depthHalf);
}

/** One square hole of a twin-hole slab, positioned along the slab's split axis. */
export interface TwinHole {
  /** Centre along the split axis. */
  c: number;
  /** Half-extent on both axes. */
  half: number;
  /** Colour of this hole's lip. */
  lip: PartRole;
}

/**
 * A slab with two square holes side by side on one axis, sharing a centre on
 * the other, separated by a solid wall.
 *
 * `axis` is the axis the holes are laid out along; `cv` is their shared centre
 * on the other axis. The holes must not overlap.
 */
export function addSlabWithTwinHoles(
  parts: ObstaclePart[],
  axis: 'x' | 'y',
  cv: number,
  a: TwinHole,
  b: TwinHole,
  extent: number,
  depthHalf: number,
  role: PartRole,
): void {
  const lo = a.c <= b.c ? a : b;
  const hi = a.c <= b.c ? b : a;
  const box = (u: number, v: number, hu: number, hv: number, boxRole: PartRole): void => {
    if (axis === 'x') addBox(parts, u, v, 0, hu, hv, depthHalf, false, boxRole);
    else addBox(parts, v, u, 0, hv, hu, depthHalf, false, boxRole);
  };

  // The window holding both holes and their lips.
  const uMin = lo.c - lo.half - LIP;
  const uMax = hi.c + hi.half + LIP;
  const uc = (uMin + uMax) / 2;
  const hu = (uMax - uMin) / 2;
  const vHalf = Math.max(lo.half, hi.half) + LIP;
  const wx = axis === 'x' ? uc : cv;
  const wy = axis === 'x' ? cv : uc;
  const whx = axis === 'x' ? hu : vHalf;
  const why = axis === 'x' ? vHalf : hu;
  addPlates(parts, wx, wy, whx, why, extent, depthHalf, role);
  addRectTrim(parts, wx, wy, whx - LIP, why - LIP, depthHalf);

  // The wall between the holes.
  const wallLow = lo.c + lo.half + LIP;
  const wallHigh = hi.c - hi.half - LIP;
  if (wallHigh > wallLow) {
    box((wallLow + wallHigh) / 2, cv, (wallHigh - wallLow) / 2, vHalf, 'secondary');
  }

  // Fill above and below whichever hole is shorter than the window.
  for (const hole of [lo, hi]) {
    const top = hole.half + LIP;
    if (top < vHalf) {
      const fill = (vHalf - top) / 2;
      const offset = (vHalf + top) / 2;
      box(hole.c, cv + offset, top, fill, 'secondary');
      box(hole.c, cv - offset, top, fill, 'secondary');
    }
    if (axis === 'x') addRectLips(parts, hole.c, cv, hole.half, hole.half, depthHalf, hole.lip);
    else addRectLips(parts, cv, hole.c, hole.half, hole.half, depthHalf, hole.lip);
  }
}

/** Moves every part from index `from` onward by `dz` along Z. */
export function offsetPartsZ(parts: ObstaclePart[], from: number, dz: number): void {
  for (let i = from; i < parts.length; i += 1) parts[i]!.oz += dz;
}

/** Lip, hazard band and bezel around a round opening. */
export function addRoundTrim(
  parts: ObstaclePart[],
  x: number,
  y: number,
  r: number,
  depthHalf: number,
  spins: boolean,
): void {
  addRing(parts, x, y, 0, r, r + LIP, depthHalf * TRIM.LIP, spins, 'accent');
  addRing(parts, x, y, 0, r + LIP, r + LIP + BAND, depthHalf * TRIM.BAND, spins, 'hazard');
  addRing(
    parts,
    x,
    y,
    0,
    r + LIP + BAND,
    r + LIP + BAND + BEZEL,
    depthHalf * TRIM.BRACKET,
    spins,
    'secondary',
  );
}

/** Radius at which a round opening's trim ends. */
export function roundTrimOuter(r: number): number {
  return r + LIP + BAND + BEZEL;
}

/**
 * A plate with a true circular hole of radius `r` at (x, y), solid out to
 * radius `outer` from the axis, with braces running out from the opening.
 */
export function addPlateWithRoundHole(
  parts: ObstaclePart[],
  x: number,
  y: number,
  r: number,
  outer: number,
  depthHalf: number,
  spins: boolean,
  role: PartRole,
  braces = 8,
  firstBrace = 0,
): void {
  const reach = outer + Math.hypot(x, y);
  addRing(parts, x, y, 0, r + LIP, reach, depthHalf, spins, role);
  addRoundTrim(parts, x, y, r, depthHalf, spins);
  for (let i = 0; i < braces; i += 1) {
    addBeam(
      parts,
      x,
      y,
      firstBrace + (i / braces) * Math.PI * 2,
      roundTrimOuter(r) - BEZEL / 2,
      reach,
      BRACE_HALF,
      depthHalf * TRIM.BRACE,
      spins,
      'secondary',
    );
  }
}

/**
 * The fixed collar a moving body turns or slides behind. It carries the body
 * out to the tunnel wall and stands proud of everything that moves.
 */
export function addHousing(parts: ObstaclePart[], depthHalf: number): void {
  const inner = TUNNEL.HOUSING_RADIUS;
  addRing(parts, 0, 0, 0, inner, inner + 0.9, depthHalf * (TRIM.HOUSING + 0.06), false, 'hazard');
  addRing(parts, 0, 0, 0, inner + 0.9, FRAME_OUTER, depthHalf * TRIM.HOUSING, false, 'secondary');
}

/** A layered hub at the centre of a fan: drum, glowing ring and cap. */
export function addHub(parts: ObstaclePart[], radius: number, depthHalf: number): void {
  addRing(parts, 0, 0, 0, 0, radius, depthHalf * 1.2, true, 'secondary');
  addRing(parts, 0, 0, 0, radius * 0.5, radius * 0.72, depthHalf * 1.3, true, 'accent');
}

/**
 * Radial blades. Each is one straight beam turned to its own angle, with a
 * glowing spine and a hazard-striped root and tip.
 */
export function addArms(
  parts: ObstaclePart[],
  count: number,
  hubR: number,
  outerR: number,
  halfThickness: number,
  depthHalf: number,
): void {
  if (outerR <= hubR || count <= 0) return;
  const inner = hubR * 0.8;
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    addBeam(parts, 0, 0, angle, inner, outerR, halfThickness, depthHalf, true, 'primary');
    addBeam(parts, 0, 0, angle, hubR + 1.2, outerR - 3.4, 0.17, depthHalf * TRIM.LIP, true, 'accent');
    addBeam(parts, 0, 0, angle, outerR - 3, outerR, halfThickness - 0.06, depthHalf * TRIM.BAND, true, 'hazard');
  }
}

/**
 * Largest circle that fits in the sector between two radial arms, measured at
 * radius `r` along the sector centre line. Conservative: it ignores the extra
 * room available further out, so a validated opening is never optimistic.
 */
export function sectorOpeningRadius(
  r: number,
  sectorHalfAngle: number,
  armHalfThickness: number,
): number {
  return r * Math.sin(sectorHalfAngle) - armHalfThickness;
}

/** Radius at which a sector first admits a circle of the requested size. */
export function radiusForSectorOpening(
  wanted: number,
  sectorHalfAngle: number,
  armHalfThickness: number,
): number {
  return (wanted + armHalfThickness) / Math.sin(sectorHalfAngle);
}
