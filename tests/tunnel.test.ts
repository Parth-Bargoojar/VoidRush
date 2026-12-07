/**
 * [PRD 6 / 16 / 17] Procedural tunnel variation: the round tube changes radius,
 * surface, roll, wall pattern and light placement, and breathes — and none of
 * it can ever reach into the box the player flies in, or reveal a gap around an
 * obstacle that the player could not actually use.
 */

import { describe, expect, it } from 'vitest';
import { SPEED, WORLD } from '../src/config/GameConfig';
import { COLLISION } from '../src/config/GameConfig';
import { OBSTACLE_FRAME_OUTER, TUNNEL, breathOffset } from '../src/config/TunnelConfig';
import { DifficultyManager, createDifficultyState } from '../src/game/DifficultyManager';
import { ALL_OBSTACLE_TYPES, ObstacleFactory } from '../src/obstacles/ObstacleFactory';
import { CombinationObstacle } from '../src/obstacles/CombinationObstacle';
import type { BaseObstacle } from '../src/obstacles/Obstacle';
import { Rng } from '../src/utils/Random';
import type { Opening } from '../src/types';
import {
  BLOCKS_PER_SEGMENT,
  blockSeparation,
  generateSegmentPattern,
  ringBlockCount,
  type TunnelBlock,
  type TunnelPattern,
} from '../src/world/TunnelGenerator';
import { SECTION_LENGTH, TunnelProfile, createTunnelShape } from '../src/world/TunnelProfile';

const REACHABLE = WORLD.PLAYER_CLAMP + WORLD.PLAYER_RADIUS;
const HALF_BLOCK = WORLD.BLOCK_SIZE / 2;
const difficulty = new DifficultyManager();

/** Keyframe index at which the run has been going `seconds`. */
function keyframeAt(seconds: number): number {
  return Math.floor(difficulty.distanceAt(seconds) / SECTION_LENGTH);
}

/** Distance from the axis to a block's inner face, which faces the axis. */
function innerRadius(block: TunnelBlock): number {
  return Math.hypot(block.x, block.y) - block.depth;
}

/** Splits a pattern into its rings, one per row depth. */
function rings(pattern: TunnelPattern): TunnelBlock[][] {
  const byZ = new Map<number, TunnelBlock[]>();
  for (const block of pattern) {
    const ring = byZ.get(block.z) ?? [];
    ring.push(block);
    byZ.set(block.z, ring);
  }
  return [...byZ.values()];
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
  it('never places a block inside the reachable box, at any width, roll or roughness', () => {
    const pattern: TunnelPattern = [];
    let worst = Number.POSITIVE_INFINITY;
    let blocks = 0;
    for (let seed = 1; seed <= 25; seed += 1) {
      const profile = new TunnelProfile();
      profile.reset(seed * 104729);
      // Every 3rd segment out to ~6 minutes at top speed covers every phase.
      for (let index = 0; index < 900; index += 3) {
        generateSegmentPattern(seed * 104729, index, pattern, profile);
        for (const block of pattern) {
          worst = Math.min(worst, blockSeparation(block, REACHABLE));
        }
        blocks += pattern.length;
      }
    }
    expect(blocks).toBeGreaterThan(1_000_000);
    // Separating-axis distance, not a centre-point test: every block is turned
    // to face the axis and is checked against its true footprint.
    expect(worst).toBeGreaterThanOrEqual(-1e-9);
  });

  it('keeps every inner face beyond the corners of the reachable box, facing the axis', () => {
    let nearest = Number.POSITIVE_INFINITY;
    let worstFacing = 1;
    forEachSegment(25, 3, (pattern) => {
      for (const block of pattern) {
        nearest = Math.min(nearest, innerRadius(block));
        // Turned to face the axis, so its inner face is perpendicular to the
        // radius: the angle between them has a cosine of exactly 1.
        worstFacing = Math.min(worstFacing, Math.cos(Math.atan2(block.y, block.x) - block.rot));
      }
    });
    expect(worstFacing).toBeCloseTo(1, 9);
    // The circle through the reachable square's corners: clear at every angle.
    expect(nearest).toBeGreaterThanOrEqual(TUNNEL.SAFE_RADIUS - 1e-9);
    expect(TUNNEL.SAFE_RADIUS).toBeGreaterThanOrEqual(Math.SQRT2 * REACHABLE);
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

  it('closes every ring, with no seam even at the top of a breath', () => {
    let checked = 0;
    let offEighths = 0;
    let worstNeeded = 0;
    forEachSegment(10, 7, (pattern) => {
      for (const ring of rings(pattern)) {
        const count = ring.length;
        // Rails and stripes land exactly on the diagonals and the axes.
        if (count % 8 !== 0) offEighths += 1;
        let widest = 0;
        for (const block of ring) widest = Math.max(widest, innerRadius(block));
        // Each block's face half-width must reach its neighbour's at the
        // widest the ring ever gets: the deepest face, fully breathed out.
        const needed = (widest + TUNNEL.BREATH_AMPLITUDE) * Math.tan(Math.PI / count);
        worstNeeded = Math.max(worstNeeded, needed);
        checked += 1;
      }
    });
    expect(checked).toBeGreaterThan(10_000);
    expect(offEighths).toBe(0);
    expect(worstNeeded).toBeLessThan(HALF_BLOCK);
  });

  it('is round: a calm ring is evenly spaced at one radius, give or take protrusion', () => {
    const profile = new TunnelProfile();
    profile.reset(5, true);
    const pattern: TunnelPattern = [];
    generateSegmentPattern(5, 4, pattern, profile);
    const count = ringBlockCount(TUNNEL.RADIUS_START);
    for (const ring of rings(pattern)) {
      expect(ring).toHaveLength(count);
      for (let j = 0; j < ring.length; j += 1) {
        const face = innerRadius(ring[j]!);
        expect(face).toBeLessThanOrEqual(TUNNEL.RADIUS_START + 1e-9);
        expect(face).toBeGreaterThanOrEqual(TUNNEL.RADIUS_START - WORLD.BLOCK_PROTRUSION - 1e-9);
        const angle = Math.atan2(ring[j]!.y, ring[j]!.x);
        const expected = (Math.PI * 2 * j) / count;
        expect(Math.cos(angle - expected)).toBeCloseTo(1, 9);
      }
    }
  });

  it('never fills a segment to the instance-buffer capacity', () => {
    const pattern: TunnelPattern = [];
    let most = 0;
    for (let seed = 1; seed <= 15; seed += 1) {
      const profile = new TunnelProfile();
      profile.reset(seed);
      for (let index = 0; index < 900; index += 1) {
        generateSegmentPattern(seed, index, pattern, profile);
        most = Math.max(most, pattern.length);
      }
    }
    // Hitting the cap would silently drop blocks and open holes in the wall.
    expect(most).toBeLessThan(BLOCKS_PER_SEGMENT);
  });

  it('keeps the radius range inside what the safety rule allows', () => {
    // The narrowest smooth tube still clears the corners at full protrusion.
    expect(TUNNEL.RADIUS_MIN - WORLD.BLOCK_PROTRUSION).toBeGreaterThan(TUNNEL.SAFE_RADIUS);
    expect(TUNNEL.RADIUS_END).toBeGreaterThanOrEqual(TUNNEL.RADIUS_MIN);
    expect(TUNNEL.RADIUS_START).toBeLessThanOrEqual(TUNNEL.RADIUS_MAX);
    expect(TUNNEL.RADIUS_CAP).toBeGreaterThanOrEqual(TUNNEL.RADIUS_MAX);
  });

  it('keeps spinning-obstacle frames beyond near-miss range of the reachable box', () => {
    expect(TUNNEL.SPIN_FRAME_INNER - REACHABLE).toBeGreaterThan(COLLISION.NEAR_MISS_CLOSE);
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
   * A grid over the whole band between the reachable box (plus near-miss
   * range) and the frame's outer edge. Any rolled or widened wall section can
   * put its inner face anywhere in this band, so all of it must be solid.
   */
  const probes: Array<[number, number]> = [];
  const inner = TUNNEL.SPIN_FRAME_INNER + 0.05;
  const outer = OBSTACLE_FRAME_OUTER - 0.3;
  for (let x = -outer; x <= outer; x += 1.9) {
    for (let y = -outer; y <= outer; y += 1.9) {
      const ring = Math.max(Math.abs(x), Math.abs(y));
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
    // A square frame of half-size F covers the disc of radius F, so it meets
    // the wall wherever the deepest inner face, breathed out, is inside F.
    let deepest = 0;
    forEachSegment(10, 5, (pattern) => {
      for (const block of pattern) deepest = Math.max(deepest, innerRadius(block));
    });
    expect(deepest + TUNNEL.BREATH_AMPLITUDE).toBeLessThan(OBSTACLE_FRAME_OUTER - 0.5);
  });
});
