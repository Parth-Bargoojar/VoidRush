/**
 * The procedural edge texture is built from maths alone, so its guarantees are
 * checked here in Node: a full-brightness rim, and a face never darker than
 * the interior the contrast test holds the obstacle palette to.
 */

import { describe, expect, it } from 'vitest';
import { ClampToEdgeWrapping, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three';
import { TUNNEL, breathOffset } from '../src/config/TunnelConfig';
import { VISUAL } from '../src/config/VisualConfig';
import {
  BREATH_UNIFORMS,
  MATERIALS,
  applyBreathing,
  createVoxelEdgeTexture,
  setTunnelBreath,
} from '../src/rendering/Materials';

describe('tunnel breathing', () => {
  /** What the shader computes for a block at camera-space depth `z`. */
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
          // A block at depth z sits at distance - z along the tube.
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

  it('patches both tunnel materials, and only them', () => {
    expect(MATERIALS.tunnel.onBeforeCompile).toBe(applyBreathing);
    expect(MATERIALS.tunnelAccent.onBeforeCompile).toBe(applyBreathing);
    expect(MATERIALS.obstacle.onBeforeCompile).not.toBe(applyBreathing);

    for (const lib of [ShaderLib.standard, ShaderLib.basic]) {
      const shader = {
        uniforms: {},
        vertexShader: lib.vertexShader,
        fragmentShader: lib.fragmentShader,
      } as unknown as WebGLProgramParametersWithUniforms;
      applyBreathing(shader);
      expect(shader.vertexShader).toContain('uniform float uBreathPhase;');
      expect(shader.vertexShader).toContain('transformed += transpose( breathBasis )');
      // Shared uniform objects, so one update per frame reaches every program.
      expect(shader.uniforms['uBreathPhase']).toBe(BREATH_UNIFORMS.uBreathPhase);
    }
  });
});

describe('voxel edge texture', () => {
  const texture = createVoxelEdgeTexture();
  const { data, width, height } = texture.image as { data: Uint8Array; width: number; height: number };
  const at = (x: number, y: number): number => data[(y * width + x) * 4]!;

  it('is 128 by 128 and clamps at the edges', () => {
    expect(width).toBe(128);
    expect(height).toBe(128);
    expect(texture.wrapS).toBe(ClampToEdgeWrapping);
    expect(texture.wrapT).toBe(ClampToEdgeWrapping);
    expect(texture.generateMipmaps).toBe(true);
  });

  it('has a white rim and a darker face', () => {
    expect(at(0, 64)).toBe(255);
    expect(at(64, 3)).toBe(255);
    expect(at(40, 40)).toBeLessThan(255);
  });

  it('never drops below the readable interior', () => {
    const floor = Math.round(VISUAL.OBSTACLE_FACE_INTERIOR * 255);
    let min = 255;
    for (let i = 0; i < data.length; i += 4) min = Math.min(min, data[i]!);
    expect(min).toBe(floor);
  });

  it('is symmetric, so orientation on a face does not matter', () => {
    for (let y = 0; y < height; y += 7) {
      for (let x = 0; x < width; x += 7) {
        expect(at(x, y)).toBe(at(width - 1 - x, y));
        expect(at(x, y)).toBe(at(x, height - 1 - y));
      }
    }
  });
});
