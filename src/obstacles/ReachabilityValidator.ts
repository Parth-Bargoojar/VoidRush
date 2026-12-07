/**
 * VOIDRUSH — reachability proof.
 *
 * No obstacle reaches the world without passing through here. The proof has two
 * independent halves, and both must succeed:
 *
 *  1. An analytic envelope check. Starting from where the player provably was
 *     on leaving the previous obstacle — with zero velocity, and charging two
 *     time constants for accelerating and settling — can the player reach this
 *     opening in the time available?
 *
 *  2. A direct geometric check against the actual collision volumes at the
 *     crossing time and at both edges of the timing window. This catches any
 *     disagreement between an archetype's declared opening and the geometry it
 *     really built, which is the failure mode an analytic check alone would
 *     miss.
 *
 * Time-varying obstacles are evaluated at the predicted crossing time, and must
 * stay valid across a +/-0.12 s window so the player is never asked to be
 * frame-perfect. An opening may move and may change size across that window;
 * both are charged against it.
 *
 * "Where the player was" is usually a point: the centre of the previous
 * opening. A split gate has two ways through, so it reports a region instead,
 * and every point of that region must be able to reach the next opening.
 *
 * The serpent, which the player steers through rather than across, gets a
 * third check: a reference pilot is flown through its bore (see
 * `validateSerpent`).
 */

import { SERPENT } from '../config/ArchetypeConfig';
import { GENERATION, MOVEMENT, TIMING, WORLD } from '../config/GameConfig';
import { createPlayer, resetPlayer, stepPlayer } from '../game/Player';
import type { InputState, Opening } from '../types';
import { CombinationObstacle } from './CombinationObstacle';
import type { BaseObstacle, ExitRegion } from './Obstacle';
import { SerpentTube, type BorePoint } from './SerpentTube';
import { OPENING_BOUND } from './shapes';

export interface ReachabilityRequest {
  /** Centre of the region the player was in on leaving the previous obstacle. */
  prevX: number;
  prevY: number;
  /** Crossing time of the previously committed obstacle. */
  prevTCross: number;
  /** Effective lateral speed, already scaled by the sensitivity setting. */
  lateralSpeed: number;
  /** Movement response time constant. */
  tau: number;
  /** Extra clearance beyond the player radius demanded at this difficulty. */
  reachMargin: number;
  /**
   * Per-axis half-extent of that region. Zero, or omitted, after a body with a
   * single way through; a split gate widens it to cover both of its holes.
   */
  prevSlackX?: number;
  prevSlackY?: number;
}

export interface ReachabilityResult {
  ok: boolean;
  /** Centre of the opening that was proved. */
  exitX: number;
  exitY: number;
  exitHalf: number;
  /**
   * When the player leaves the obstacle. For a plain body this is its crossing
   * time; for a combination or a serpent it is the last layer's or section's,
   * which is later than the body's centre. The next obstacle must be planned
   * from this.
   */
  exitTCross: number;
  /**
   * The region the player may occupy on leaving: centre and per-axis
   * half-extent. The same as the exit point, with no slack, unless the body has
   * more than one way through.
   */
  regionX: number;
  regionY: number;
  slackX: number;
  slackY: number;
  /** Populated when `ok` is false; used by tests and diagnostics. */
  reason: string;
}

const FAIL_UNREACHABLE = 'unreachable';
const FAIL_TOO_TIGHT = 'opening-too-tight';
const FAIL_OUT_OF_BOX = 'opening-outside-clamp-box';
const FAIL_GEOMETRY = 'geometry-blocks-opening';
const FAIL_NO_OPENING = 'no-openings';
const FAIL_PILOT = 'pilot-could-not-follow-bore';

function failure(reason: string, tCross: number): ReachabilityResult {
  return {
    ok: false,
    exitX: 0,
    exitY: 0,
    exitHalf: 0,
    exitTCross: tCross,
    regionX: 0,
    regionY: 0,
    slackX: 0,
    slackY: 0,
    reason,
  };
}

/**
 * The furthest the player can be asked to travel on one axis in `travel`
 * seconds, conservatively: from rest, charged two time constants, then derated
 * by the safety factor.
 */
export function reachBudget(travel: number, lateralSpeed: number, tau: number): number {
  const usable = Math.max(0, travel - GENERATION.REACH_TAU_CHARGE * tau);
  return lateralSpeed * usable * GENERATION.REACH_SAFETY;
}

interface WindowStats {
  /** Largest displacement of the opening's centre across the window. */
  dx: number;
  dy: number;
  radial: number;
  /** Smallest half-extents across the window, the crossing included. */
  minHx: number;
  minHy: number;
}

const STATS: WindowStats = { dx: 0, dy: 0, radial: 0, minHx: 0, minHy: 0 };

/**
 * How the opening moves and shrinks across the crossing window. An opening
 * that does not exist at an edge of the window has no size there.
 */
function windowStats(
  obstacle: BaseObstacle,
  openingIndex: number,
  base: Opening,
  tCross: number,
): WindowStats {
  STATS.dx = 0;
  STATS.dy = 0;
  STATS.radial = 0;
  STATS.minHx = base.hx;
  STATS.minHy = base.hy;
  for (const offset of [-GENERATION.TIMING_WINDOW, GENERATION.TIMING_WINDOW]) {
    const sample = obstacle.getOpenings(tCross + offset)[openingIndex];
    if (!sample) {
      STATS.minHx = 0;
      STATS.minHy = 0;
      continue;
    }
    const ex = Math.abs(sample.cx - base.cx);
    const ey = Math.abs(sample.cy - base.cy);
    STATS.dx = Math.max(STATS.dx, ex);
    STATS.dy = Math.max(STATS.dy, ey);
    STATS.radial = Math.max(STATS.radial, Math.hypot(ex, ey));
    STATS.minHx = Math.min(STATS.minHx, sample.hx);
    STATS.minHy = Math.min(STATS.minHy, sample.hy);
  }
  return STATS;
}

/** The opening that actually survives the crossing window. */
function effectiveOpening(opening: Opening, stats: WindowStats): { hx: number; hy: number } {
  if (opening.shape === 'circle') {
    const r = Math.min(stats.minHx, stats.minHy) - stats.radial;
    return { hx: r, hy: r };
  }
  return { hx: stats.minHx - stats.dx, hy: stats.minHy - stats.dy };
}

/**
 * The analytic half of the proof for one opening. Returns '' when the opening
 * is wide enough, inside the clamp box, and reachable in time from every point
 * of the previous exit region.
 *
 * With a region rather than a point, a player at its edge only has to reach
 * the part of the opening nearest them, so the opening's spare width (beyond
 * what the player needs) is credited against the region's slack — but never
 * against the distance between centres, which keeps the check exactly as
 * strict as it always was when there is no slack.
 */
function checkOpening(
  opening: Opening,
  effective: { hx: number; hy: number },
  tCross: number,
  request: ReachabilityRequest,
): string {
  const travel = tCross - request.prevTCross;
  const budget = reachBudget(travel, request.lateralSpeed, request.tau);
  const required = WORLD.PLAYER_RADIUS + request.reachMargin;
  const half = Math.min(effective.hx, effective.hy);

  if (half < required) return FAIL_TOO_TIGHT;
  if (Math.abs(opening.cx) + half > OPENING_BOUND || Math.abs(opening.cy) + half > OPENING_BOUND) {
    return FAIL_OUT_OF_BOX;
  }

  // Spare width per axis. A disc is credited only its inscribed square.
  const spareX =
    opening.shape === 'circle' ? (half - required) * Math.SQRT1_2 : effective.hx - required;
  const spareY =
    opening.shape === 'circle' ? (half - required) * Math.SQRT1_2 : effective.hy - required;
  const needX = Math.abs(opening.cx - request.prevX) + Math.max(0, (request.prevSlackX ?? 0) - spareX);
  const needY = Math.abs(opening.cy - request.prevY) + Math.max(0, (request.prevSlackY ?? 0) - spareY);
  if (needX > budget || needY > budget) return FAIL_UNREACHABLE;
  return '';
}

const REGION: ExitRegion = { x: 0, y: 0, slackX: 0, slackY: 0 };

/**
 * Validates one body against one starting region. Combinations recurse through
 * this per layer, chaining the start region from the layer before.
 */
function validateBody(
  obstacle: BaseObstacle,
  tCross: number,
  request: ReachabilityRequest,
): ReachabilityResult {
  const openings = obstacle.getOpenings(tCross);
  if (openings.length === 0) return failure(FAIL_NO_OPENING, tCross);

  let lastReason = FAIL_UNREACHABLE;

  for (let i = 0; i < openings.length; i += 1) {
    const opening = openings[i]!;
    const effective = effectiveOpening(opening, windowStats(obstacle, i, opening, tCross));
    const reason = checkOpening(opening, effective, tCross, request);
    if (reason !== '') {
      lastReason = reason;
      continue;
    }

    // Independent geometric proof: a player sphere parked at the opening centre
    // must clear real geometry at both window edges and at the crossing itself.
    let blocked = false;
    for (const offset of [-GENERATION.TIMING_WINDOW, 0, GENERATION.TIMING_WINDOW]) {
      const clearance = obstacle.distanceToSolid(opening.cx, opening.cy, 0, tCross + offset, 0);
      if (clearance < WORLD.PLAYER_RADIUS) {
        blocked = true;
        break;
      }
    }
    if (blocked) {
      lastReason = FAIL_GEOMETRY;
      continue;
    }

    const region = obstacle.exitRegion(opening, REGION);
    return {
      ok: true,
      exitX: opening.cx,
      exitY: opening.cy,
      exitHalf: Math.min(effective.hx, effective.hy),
      exitTCross: tCross,
      regionX: region.x,
      regionY: region.y,
      slackX: region.slackX,
      slackY: region.slackY,
      reason: '',
    };
  }

  return failure(lastReason, tCross);
}

/* ------------------------------------------------------------------ *
 * Serpent: a flight test through the bore
 * ------------------------------------------------------------------ */

const PILOT = createPlayer();
const PILOT_INPUT: InputState = { up: false, down: false, left: false, right: false };
const AIM: BorePoint = { x: 0, y: 0 };

/**
 * Proves a serpent passable. A reference pilot is flown through the bore using
 * only digital input — the strictest control scheme, since analog input can
 * always reproduce it — at the player's actual lateral speed and with the real
 * movement model. It aims a little ahead along the bore's centre line, ignores
 * errors inside a small dead band, and must keep a clearance margin from every
 * wall, sampled several times per fixed step, from before the mouth to beyond
 * the exit.
 *
 * The pilot starts at rest on the mouth's centre line, so the mouth is checked
 * like any opening, but at the time the flight starts rather than when the
 * mouth arrives: the player is then proved able to be where the pilot starts.
 *
 * The pilot ends near the exit, not necessarily on its centre or at rest. The
 * next obstacle is proved from a region around the exit that covers both its
 * remaining offset and how far its remaining velocity could carry it, |v| tau,
 * since the movement model is first order.
 */
export function validateSerpent(
  tube: SerpentTube,
  request: ReachabilityRequest,
): ReachabilityResult {
  const dt = TIMING.FIXED_DT;
  // From before the mouth's front face to beyond the last section's back face.
  const lead = (SERPENT.SECTION_DEPTH_HALF + WORLD.PLAYER_RADIUS + SERPENT.PROOF_LEAD) / tube.speed;
  const tStart = tube.entryTCross - lead;
  const steps = Math.ceil((tube.exitTCross + lead - tStart) / dt);

  const mouth = tube.getOpenings(tube.entryTCross)[0];
  if (!mouth) return failure(FAIL_NO_OPENING, tStart);
  const reason = checkOpening(mouth, { hx: mouth.hx, hy: mouth.hy }, tStart, request);
  if (reason !== '') return failure(reason, tStart);

  const sensitivity = request.lateralSpeed / MOVEMENT.MAX_LATERAL_SPEED;
  const needed = WORLD.PLAYER_RADIUS + SERPENT.PROOF_MARGIN;
  const dead = SERPENT.PILOT_DEADBAND;

  resetPlayer(PILOT);
  PILOT.x = mouth.cx;
  PILOT.y = mouth.cy;
  PILOT.prevX = mouth.cx;
  PILOT.prevY = mouth.cy;

  for (let i = 0; i < steps; i += 1) {
    const t0 = tStart + i * dt;
    tube.pathAt(t0 + dt + SERPENT.PILOT_LOOKAHEAD, AIM);
    const ex = AIM.x - PILOT.x;
    const ey = AIM.y - PILOT.y;
    PILOT_INPUT.left = ex < -dead;
    PILOT_INPUT.right = ex > dead;
    PILOT_INPUT.down = ey < -dead;
    PILOT_INPUT.up = ey > dead;
    stepPlayer(PILOT, PILOT_INPUT, dt, sensitivity);

    for (let s = 1; s <= SERPENT.PROOF_SUBSAMPLES; s += 1) {
      const u = s / SERPENT.PROOF_SUBSAMPLES;
      const px = PILOT.prevX + (PILOT.x - PILOT.prevX) * u;
      const py = PILOT.prevY + (PILOT.y - PILOT.prevY) * u;
      const t = t0 + dt * u;
      if (tube.distanceToSolid(px, py, 0, t, tube.zAt(t)) < needed) {
        return failure(FAIL_PILOT, tStart);
      }
    }
  }

  return {
    ok: true,
    exitX: tube.exitX,
    exitY: tube.exitY,
    exitHalf: tube.bore,
    exitTCross: tStart + steps * dt,
    regionX: tube.exitX,
    regionY: tube.exitY,
    slackX: Math.abs(PILOT.x - tube.exitX) + Math.abs(PILOT.vx) * request.tau,
    slackY: Math.abs(PILOT.y - tube.exitY) + Math.abs(PILOT.vy) * request.tau,
    reason: '',
  };
}

/**
 * Proves that `obstacle` is passable given where the player must have been.
 * Combination bodies are chained layer by layer, so each sub-layer inherits the
 * exit region of the one before it.
 */
export function validateReachability(
  obstacle: BaseObstacle,
  tCross: number,
  request: ReachabilityRequest,
): ReachabilityResult {
  if (obstacle instanceof CombinationObstacle) {
    let cursor: ReachabilityRequest = request;
    let result: ReachabilityResult = failure(FAIL_NO_OPENING, tCross);
    for (const layer of obstacle.layers) {
      result = validateBody(layer.obstacle, layer.tCross, cursor);
      if (!result.ok) return result;
      cursor = {
        ...cursor,
        prevX: result.regionX,
        prevY: result.regionY,
        prevSlackX: result.slackX,
        prevSlackY: result.slackY,
        prevTCross: layer.tCross,
      };
    }
    return result;
  }

  if (obstacle instanceof SerpentTube) return validateSerpent(obstacle, request);

  return validateBody(obstacle, tCross, request);
}
