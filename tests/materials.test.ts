/**
 * The renderer draws what the simulation says is solid. What can be checked
 * without a graphics card is checked here: the templates have the size and
 * facing the shaders assume, every part role has a finish, and the breath the
 * shader is given matches the reference.
 */

import { describe, expect, it } from 'vitest';
import type { BufferGeometry } from 'three';
import { RENDER } from '../src/config/GameConfig';
import { TUNNEL, breathOffset } from '../src/config/TunnelConfig';
import { ALL_OBSTACLE_TYPES, ObstacleFactory } from '../src/obstacles/ObstacleFactory';
import type { RenderBody } from '../src/obstacles/Obstacle';
import { BEVEL_BOX, BEVEL_RING, HULL_SEGMENT, instanced } from '../src/rendering/Geometries';
import { MATERIALS, MATERIAL_COUNT, ROLE_INDEX } from '../src/rendering/Materials';
import {
  BREATH_UNIFORMS,
  SHARED_UNIFORMS,
  applyPaletteUniforms,
  setTunnelBreath,
  wrapDistance,
} from '../src/rendering/Shading';
import { RESOLVED_PALETTES } from '../src/rendering/Palettes';
import { Rng } from '../src/utils/Random';

/** Checks every normal is a unit vector and every index is in range. */
function expectSound(geometry: BufferGeometry): void {
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i += 1) {
    expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 5);
  }
  const index = geometry.getIndex()!;
  for (let i = 0; i < index.count; i += 1) expect(index.getX(i)).toBeLessThan(normal.count);
}

describe('geometry templates', () => {
  it('are well formed', () => {
    for (const geometry of [BEVEL_BOX, BEVEL_RING, HULL_SEGMENT]) expectSound(geometry);
  });

  it('make a box exactly as large as its collision volume', () => {
    // A corner is sign * half-size, less a bevel. Each side must have vertices
    // with no bevel on that axis, or the box would be drawn smaller than it is.
    const position = BEVEL_BOX.getAttribute('position');
    const inset = BEVEL_BOX.getAttribute('aInset');
    const reached = new Set<string>();
    for (let i = 0; i < position.count; i += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        const sign = position.getComponent(i, axis);
        expect(Math.abs(sign)).toBe(1);
        if (inset.getComponent(i, axis) === 0) reached.add(`${axis}:${sign}`);
      }
    }
    expect([...reached].sort()).toEqual(['0:-1', '0:1', '1:-1', '1:1', '2:-1', '2:1']);
  });

  it('wind every box face outward, so none is culled', () => {
    const position = BEVEL_BOX.getAttribute('position');
    const inset = BEVEL_BOX.getAttribute('aInset');
    const normal = BEVEL_BOX.getAttribute('normal');
    const index = BEVEL_BOX.getIndex()!;
    const at = (i: number): number[] =>
      [0, 1, 2].map(
        (axis) => position.getComponent(i, axis) * (1 - 0.1 * inset.getComponent(i, axis)),
      );
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(index.getX(i + k))) as [number[], number[], number[]];
      const u = b.map((v, k) => v - a[k]!);
      const w = c.map((v, k) => v - a[k]!);
      const cross = [
        u[1]! * w[2]! - u[2]! * w[1]!,
        u[2]! * w[0]! - u[0]! * w[2]!,
        u[0]! * w[1]! - u[1]! * w[0]!,
      ];
      const n = index.getX(i);
      const facing =
        cross[0]! * normal.getX(n) + cross[1]! * normal.getY(n) + cross[2]! * normal.getZ(n);
      expect(facing).toBeGreaterThan(0);
    }
  });

  it('share vertex data between instanced copies', () => {
    const a = instanced(BEVEL_BOX, 4, { iOffset: 3 });
    const b = instanced(BEVEL_BOX, 4, { iOffset: 3 });
    expect(a.getAttribute('position')).toBe(b.getAttribute('position'));
    expect(a.getAttribute('iOffset')).not.toBe(b.getAttribute('iOffset'));
  });
});

describe('obstacle rendering', () => {
  it('has room and a finish for every part of every obstacle', () => {
    const factory = new ObstacleFactory();
    const bodies: RenderBody[] = [];
    for (const type of ALL_OBSTACLE_TYPES) {
      for (let seed = 1; seed <= 20; seed += 1) {
        const obstacle = factory.acquire(type);
        obstacle.spawn(
          { id: 1, z: 0, tCross: 60, targetX: 2, targetY: -1, openingHalf: 3, difficulty: 1, speed: 90 },
          new Rng(seed),
        );
        const count = obstacle.renderBodies(bodies);
        for (let i = 0; i < count; i += 1) {
          const tally = new Map<string, number>();
          for (const part of bodies[i]!.source.parts) {
            expect(ROLE_INDEX[part.role]).toBeDefined();
            const key = `${part.spins}:${part.ring}`;
            tally.set(key, (tally.get(key) ?? 0) + 1);
          }
          // Past the capacity a solid would be hit without being seen.
          for (const [key, parts] of tally) {
            expect(parts, `${type} ${key}`).toBeLessThanOrEqual(RENDER.OBSTACLE_INSTANCE_CAPACITY);
          }
        }
        factory.release(obstacle);
      }
    }
  });

  it('uses few materials, all fed by one set of uniforms', () => {
    expect(MATERIAL_COUNT).toBeLessThanOrEqual(12);
    for (const material of [MATERIALS.obstacleBox, MATERIALS.obstacleRing, MATERIALS.hull, MATERIALS.fitting]) {
      expect(material.uniforms['uDistance']).toBe(SHARED_UNIFORMS.uDistance);
      expect(material.uniforms['uPrimary']).toBe(SHARED_UNIFORMS.uPrimary);
    }
    applyPaletteUniforms(RESOLVED_PALETTES[1]!);
    expect(MATERIALS.hull.uniforms['uLight']!.value.getHex()).toBe(RESOLVED_PALETTES[1]!.light);
  });

  it('wraps the run distance without losing precision', () => {
    for (const distance of [0, 1, 2879.5, 2880, 1_000_000.25]) {
      const wrapped = wrapDistance(distance);
      expect(wrapped).toBeGreaterThanOrEqual(0);
      expect(wrapped).toBeLessThan(TUNNEL.WRAP_LENGTH);
      expect((distance - wrapped) % TUNNEL.WRAP_LENGTH).toBeCloseTo(0, 6);
    }
    // Segments start one length behind the origin.
    expect(wrapDistance(-45)).toBe(TUNNEL.WRAP_LENGTH - 45);
  });
});

describe('tunnel breathing', () => {
  /** What the shader computes for a point at camera-space depth `z`. */
  function shaderOffset(z: number): number {
    const { uBreathPhase, uBreathWaveNumber, uBreathAmplitude } = BREATH_UNIFORMS;
    return 0.5 * uBreathAmplitude.value * (1 - Math.cos(uBreathPhase.value - uBreathWaveNumber.value * z));
  }

  it('matches the reference breath at any time, distance and depth', () => {
    for (const time of [0, 1.3, 17.25, 3599.9]) {
      for (const distance of [0, 42, 9_876.5, 250_000]) {
        setTunnelBreath(time, distance, TUNNEL.BREATH_AMPLITUDE);
        expect(BREATH_UNIFORMS.uBreathPhase.value).toBeGreaterThanOrEqual(0);
        expect(BREATH_UNIFORMS.uBreathPhase.value).toBeLessThan(Math.PI * 2);
        for (const z of [0, -30, -210, -420]) {
          // A point at depth z sits at distance - z along the tube.
          expect(shaderOffset(z)).toBeCloseTo(breathOffset(time, distance - z), 6);
        }
      }
    }
  });

  it('holds still for reduced motion and never exceeds the amplitude', () => {
    setTunnelBreath(2, 100, 0);
    expect(BREATH_UNIFORMS.uBreathAmplitude.value).toBe(0);
    setTunnelBreath(2, 100, 99);
    expect(BREATH_UNIFORMS.uBreathAmplitude.value).toBe(TUNNEL.BREATH_AMPLITUDE);
  });
});
