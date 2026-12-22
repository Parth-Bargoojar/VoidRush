/**
 * [PRD 6 / 16 / 17] Procedural tunnel variation: the round tube changes radius,
 * surface, roll, wall pattern and machinery, and breathes — and none of
 * it can ever reach into the box the player flies in, or reveal a gap around an
 * obstacle that the player could not actually use.
 */

import { describe, expect, it } from 'vitest';
import { COLLISION, GENERATION, SPEED, WORLD } from '../src/config/GameConfig';
import { OBSTACLE_FRAME_OUTER, TUNNEL, breathOffset } from '../src/config/TunnelConfig';
import { DifficultyManager, createDifficultyState } from '../src/game/DifficultyManager';
import { HULL_SEGMENT, HULL_TILE } from '../src/rendering/Geometries';
import { HULL_PROTRUSION } from '../src/rendering/Materials';
import { ALL_OBSTACLE_TYPES, ObstacleFactory } from '../src/obstacles/ObstacleFactory';
import { CombinationObstacle } from '../src/obstacles/CombinationObstacle';
import type { BaseObstacle } from '../src/obstacles/Obstacle';
import { OPENING_BOUND } from '../src/obstacles/shapes';
import { Rng } from '../src/utils/Random';
import type { Opening } from '../src/types';
import {
  FITTINGS_PER_SEGMENT,
  fittingInnerRadius,
  generateSegmentPattern,
  wallRadius,
  type TunnelFitting,
  type TunnelPattern,
} from '../src/world/TunnelGenerator';
import { Tunnel } from '../src/world/Tunnel';
import { SECTION_LENGTH, TunnelProfile, createTunnelShape } from '../src/world/TunnelProfile';

const REACHABLE = WORLD.PLAYER_CLAMP + WORLD.PLAYER_RADIUS;
const difficulty = new DifficultyManager();

/** Keyframe index at which the run has been going `seconds`. */
function keyframeAt(seconds: number): number {
  return Math.floor(difficulty.distanceAt(seconds) / SECTION_LENGTH);
}

/** Every seed's segments out to ~6 minutes at top speed, every phase included. */
function forEachSegment(seeds: number, stride: number, visit: (pattern: TunnelPattern) => void): void {
  const pattern: TunnelPattern = [];
  for (let seed = 1; seed <= seeds; seed += 1) {
    const profile = new TunnelProfile();
    profile.reset(seed * 104729);
    for (let index = 0; index < 900; index += stride) {
      generateSegmentPattern(seed * 104729, index, pattern, profile);
      visit(pattern);
    }
  }
}

describe('tunnel fairness', () => {
  it('keeps all machinery beyond the corners of the reachable box, at any width, roll or roughness', () => {
    let nearest = Number.POSITIVE_INFINITY;
    let count = 0;
    // Every 3rd segment out to ~6 minutes at top speed covers every phase.
    forEachSegment(25, 3, (pattern) => {
      for (const fitting of pattern) nearest = Math.min(nearest, fittingInnerRadius(fitting));
      count += pattern.length;
    });
    expect(count).toBeGreaterThan(80_000);
    // A box's inner face is square to the radius, so its centre is its nearest
    // point. The circle through the reachable square's corners is clear.
    expect(nearest).toBeGreaterThanOrEqual(TUNNEL.SAFE_RADIUS - 1e-9);
    expect(TUNNEL.SAFE_RADIUS).toBeGreaterThanOrEqual(Math.SQRT2 * REACHABLE);
  });

  it('keeps ribs, light rings, rails and pipes beyond those corners too', () => {
    expect(HULL_PROTRUSION).toBeLessThanOrEqual(WORLD.WALL_PROTRUSION);
    // The mesh itself, not only the constants it is meant to follow.
    const position = HULL_SEGMENT.getAttribute('position');
    let tallest = 0;
    for (let i = 0; i < position.count; i += 1) tallest = Math.max(tallest, position.getY(i));
    expect(tallest).toBeCloseTo(HULL_PROTRUSION, 5);

    const profile = new TunnelProfile();
    const shape = createTunnelShape();
    let nearest = Number.POSITIVE_INFINITY;
    for (let seed = 1; seed <= 25; seed += 1) {
      profile.reset(seed * 104729);
      // The hull runs straight between segment ends, so the ends are its extremes.
      for (let index = 0; index < 900; index += 1) {
        profile.sample(index * WORLD.SEGMENT_LENGTH, shape);
        nearest = Math.min(nearest, wallRadius(shape) - tallest);
      }
    }
    expect(nearest).toBeGreaterThanOrEqual(TUNNEL.SAFE_RADIUS);
  });

  it('stands machinery clear of ribs, rings, rails and pipes', () => {
    const wrap = (a: number): number => a - Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
    const profile = new TunnelProfile();
    const shape = createTunnelShape();
    const pattern: TunnelPattern = [];
    const check = (fitting: TunnelFitting, zero: number): void => {
      for (let s = TUNNEL.RIB_PITCH / 2; s <= WORLD.SEGMENT_LENGTH + 20; s += TUNNEL.RIB_PITCH) {
        expect(Math.abs(fitting.along - s)).toBeGreaterThan(fitting.halfLength + 1);
      }
      // Rails and pipes both lie on multiples of an eighth of a turn.
      const roll = profile.sample(zero + fitting.along, shape).roll;
      const arc = Math.abs(wrap(fitting.angle - roll)) * fitting.radius;
      expect(arc).toBeGreaterThan(fitting.halfWidth + 1.3);
    };
    for (let seed = 1; seed <= 5; seed += 1) {
      profile.reset(seed);
      for (let index = 0; index < 700; index += 13) {
        generateSegmentPattern(seed, index, pattern, profile);
        for (const fitting of pattern) check(fitting, (index - 1) * WORLD.SEGMENT_LENGTH);
      }
    }
  });

  it('breathes only outward, by at most the amplitude', () => {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let time = 0; time < 30; time += 0.137) {
      for (let along = 0; along < 5000; along += 37.3) {
        const offset = breathOffset(time, along);
        low = Math.min(low, offset);
        high = Math.max(high, offset);
      }
    }
    // Never inward of the rest wall, so breathing cannot reach the player.
    expect(low).toBeGreaterThanOrEqual(0);
    expect(low).toBeLessThan(0.01);
    expect(high).toBeLessThanOrEqual(TUNNEL.BREATH_AMPLITUDE);
    expect(high).toBeGreaterThan(TUNNEL.BREATH_AMPLITUDE - 0.01);
  });

  it('joins segments without a step, wherever the run distance wraps', () => {
    const tunnel = new Tunnel();
    tunnel.reset(31);
    for (let distance = 0; distance < 30_000; distance += 45) {
      tunnel.update(distance);
      const ordered = [...tunnel.segments].sort((a, b) => a.zeroDistance - b.zeroDistance);
      for (let i = 1; i < ordered.length; i += 1) {
        const before = ordered[i - 1]!;
        const after = ordered[i]!;
        expect(after.zeroDistance - before.zeroDistance).toBe(WORLD.SEGMENT_LENGTH);
        expect(wallRadius(after.near)).toBe(wallRadius(before.far));
        expect(after.near.roll).toBe(before.far.roll);
      }
    }
    // Everything the wall repeats on fits the wrap a whole number of times.
    for (const pitch of [TUNNEL.LIGHT_PITCH, TUNNEL.RIB_PITCH, HULL_TILE, 180, 3.75, 7.5]) {
      expect(TUNNEL.WRAP_LENGTH % pitch).toBe(0);
    }
  });

  it('never asks for more machinery than a segment has room for', () => {
    let most = 0;
    let least = Number.POSITIVE_INFINITY;
    forEachSegment(15, 1, (pattern) => {
      most = Math.max(most, pattern.length);
      least = Math.min(least, pattern.length);
    });
    expect(most).toBeLessThanOrEqual(FITTINGS_PER_SEGMENT);
    expect(least).toBeGreaterThan(0);
  });

  it('keeps the radius range inside what the safety rule allows', () => {
    // The narrowest smooth tube still clears the corners at full protrusion.
    expect(TUNNEL.RADIUS_MIN - WORLD.WALL_PROTRUSION).toBeGreaterThan(TUNNEL.SAFE_RADIUS);
    expect(TUNNEL.RADIUS_END).toBeGreaterThanOrEqual(TUNNEL.RADIUS_MIN);
    expect(TUNNEL.RADIUS_START).toBeLessThanOrEqual(TUNNEL.RADIUS_MAX);
    expect(TUNNEL.RADIUS_CAP).toBeGreaterThanOrEqual(TUNNEL.RADIUS_MAX);
  });

  it('keeps obstacle housings clear of every opening the rules allow', () => {
    // Straight out along an axis, beyond near-miss range of the reachable box.
    expect(TUNNEL.HOUSING_RADIUS - REACHABLE).toBeGreaterThan(COLLISION.NEAR_MISS_CLOSE);
    // The farthest point of a round opening pushed into a corner of the bound.
    for (let half = GENERATION.ABSOLUTE_MIN_OPENING; half <= OPENING_BOUND; half += 0.1) {
      expect((OPENING_BOUND - half) * Math.SQRT2 + half).toBeLessThan(TUNNEL.HOUSING_RADIUS);
    }
  });
});

describe('tunnel variation', () => {
  it('keeps the roomy smooth tube through INTRO and BUILD', () => {
    const profile = new TunnelProfile();
    for (let seed = 1; seed <= 10; seed += 1) {
      profile.reset(seed);
      const last = keyframeAt(59);
      for (let k = 0; k <= last; k += 1) {
        const keyframe = profile.keyframe(k);
        expect(keyframe.crossSection).toBe('SMOOTH');
        expect(keyframe.roll).toBe(0);
        // Larger than the narrowest the tunnel will ever become.
        expect(keyframe.radius).toBeGreaterThan(TUNNEL.RADIUS_END);
      }
    }
  });

  it('introduces both surfaces, both size variants and roll from INTENSE on', () => {
    const profile = new TunnelProfile();
    const sections = new Set<string>();
    const widths = new Set<number>();
    const patterns = new Set<string>();
    let rolled = 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      profile.reset(seed);
      for (let k = keyframeAt(61); k < keyframeAt(300); k += 1) {
        const keyframe = profile.keyframe(k);
        sections.add(keyframe.crossSection);
        widths.add(Math.round(keyframe.radius * 10) / 10);
        patterns.add(keyframe.pattern);
        if (Math.abs(keyframe.roll) > 1e-3) rolled += 1;
      }
    }
    expect([...sections].sort()).toEqual(['IRREGULAR', 'SMOOTH']);
    expect([...patterns].sort()).toEqual(['RIBS', 'RINGS', 'SCATTER', 'STRIPES']);
    expect(widths.size).toBeGreaterThanOrEqual(3);
    expect(rolled).toBeGreaterThan(0);
  });

  it('narrows the tunnel as difficulty rises', () => {
    const state = createDifficultyState();
    let previous = Number.POSITIVE_INFINITY;
    for (let t = 0; t <= 200; t += 5) {
      difficulty.stateAt(t, state);
      expect(state.tunnelRadius).toBeLessThanOrEqual(previous + 1e-12);
      previous = state.tunnelRadius;
    }
    expect(difficulty.stateAt(0, state).tunnelRadius).toBe(TUNNEL.RADIUS_START);
    expect(difficulty.stateAt(200, state).tunnelRadius).toBeCloseTo(TUNNEL.RADIUS_END);
  });

  it('changes progressively rather than jumping', () => {
    const profile = new TunnelProfile();
    profile.reset(77);
    const a = createTunnelShape();
    const b = createTunnelShape();
    const stride = 1;
    let biggestStep = 0;
    let biggestRoll = 0;
    for (let d = 0; d < SPEED.MAX * 300; d += stride) {
      profile.sample(d, a);
      profile.sample(d + stride, b);
      biggestStep = Math.max(biggestStep, Math.abs(b.radius - a.radius));
      biggestRoll = Math.max(biggestRoll, Math.abs(b.roll - a.roll));
    }
    // One world unit of travel never moves a wall more than a few centimetres.
    expect(biggestStep).toBeLessThan(0.1);
    expect(biggestRoll).toBeLessThan((1 * Math.PI) / 180);
  });

  it('keeps the menu tunnel at its calm opening shape', () => {
    const profile = new TunnelProfile();
    profile.reset(5, true);
    for (let k = 0; k < 400; k += 1) {
      const keyframe = profile.keyframe(k);
      expect(keyframe.crossSection).toBe('SMOOTH');
      expect(keyframe.roll).toBe(0);
      expect(keyframe.radius).toBe(TUNNEL.RADIUS_START);
    }
  });

  it('is reproducible from the seed', () => {
    const a: TunnelPattern = [];
    const b: TunnelPattern = [];
    const pa = new TunnelProfile();
    const pb = new TunnelProfile();
    pa.reset(2026);
    pb.reset(2026);
    for (let index = 0; index < 400; index += 7) {
      generateSegmentPattern(2026, index, a, pa);
      generateSegmentPattern(2026, index, b, pb);
      expect(b).toEqual(a);
    }
  });
});

describe('obstacles meet the widest tunnel wall', () => {
  /**
   * A grid over the whole round band between the housing and the frame's outer
   * edge. Any widened or breathing wall section can put its inner face anywhere
   * in this band, so all of it must be solid.
   */
  const probes: Array<[number, number]> = [];
  const inner = TUNNEL.HOUSING_RADIUS + 0.05;
  const outer = OBSTACLE_FRAME_OUTER - 0.3;
  for (let x = -outer; x <= outer; x += 1.9) {
    for (let y = -outer; y <= outer; y += 1.9) {
      const ring = Math.hypot(x, y);
      if (ring >= inner && ring <= outer) probes.push([x, y]);
    }
  }

  function insideOpening(opening: Opening, px: number, py: number): boolean {
    if (opening.shape === 'circle') {
      return Math.hypot(px - opening.cx, py - opening.cy) <= opening.hx;
    }
    return Math.abs(px - opening.cx) <= opening.hx && Math.abs(py - opening.cy) <= opening.hy;
  }

  function bodies(obstacle: BaseObstacle): BaseObstacle[] {
    return obstacle instanceof CombinationObstacle
      ? obstacle.layers.map((layer) => layer.obstacle)
      : [obstacle];
  }

  it('leaves no open air between any obstacle and the widest wall', () => {
    const factory = new ObstacleFactory();
    expect(probes.length).toBeGreaterThan(200);
    for (const type of ALL_OBSTACLE_TYPES) {
      for (let seed = 1; seed <= 3; seed += 1) {
        const obstacle = factory.acquire(type);
        obstacle.spawn(
          {
            id: 1,
            z: 0,
            tCross: 70,
            targetX: 3,
            targetY: -2,
            openingHalf: 3,
            difficulty: 0.8,
            speed: SPEED.MAX,
          },
          new Rng(seed),
        );
        for (const body of bodies(obstacle)) {
          // Moving and spinning bodies are checked across a full period's worth
          // of sample times, not only at the crossing.
          for (let t = 60; t <= 80; t += 2.3) {
            const openings = body.getOpenings(t);
            for (const [px, py] of probes) {
              // The body's own opening is the one gap it is allowed. A sliding
              // gate carries it outward away from the crossing time; that is
              // the planned passage moving, not open air beside the obstacle.
              if (openings.some((o) => insideOpening(o, px, py))) continue;
              const inside = body.distanceToSolid(px, py, 0, t, 0);
              expect(inside, `${type} open at (${px}, ${py}) t=${t.toFixed(2)}`).toBeLessThan(0);
            }
          }
        }
        factory.release(obstacle);
      }
    }
  });

  it('sizes the frame from the tunnel limits rather than a guess', () => {
    // The widest rest radius, fully breathed out, still sits inside the frame.
    expect(OBSTACLE_FRAME_OUTER).toBeGreaterThan(TUNNEL.RADIUS_CAP + TUNNEL.BREATH_AMPLITUDE);
  });

  it('reaches into the wall of every generated ring at the top of a breath', () => {
    // Every body covers the disc of radius F, so it meets
    // the wall wherever the deepest inner face, breathed out, is inside F.
    let deepest = 0;
    const profile = new TunnelProfile();
    const shape = createTunnelShape();
    for (let seed = 1; seed <= 10; seed += 1) {
      profile.reset(seed);
      for (let d = 0; d < SPEED.MAX * 300; d += 11) {
        deepest = Math.max(deepest, wallRadius(profile.sample(d, shape)));
      }
    }
    expect(deepest + TUNNEL.BREATH_AMPLITUDE).toBeLessThan(OBSTACLE_FRAME_OUTER - 0.5);
  });
});
