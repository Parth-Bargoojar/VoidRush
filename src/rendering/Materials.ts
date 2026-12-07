/**
 * VOIDRUSH — shared materials.
 *
 * Three materials cover the whole game. They are shared across every mesh, so
 * a run never creates a material at play time.
 *
 *  - Tunnel blocks are lit, matte and slightly rough, so the voxel walls read
 *    as architecture and give the tunnel depth.
 *  - Tunnel accents and obstacles are unlit: at full brightness they cross the
 *    bloom threshold and glow, which is what makes obstacles pop out of the
 *    environment at speed instead of being shaded into it.
 *
 * Accents and obstacles share one procedural edge texture: a full-brightness
 * rim around a slightly darker face. Instance colour multiplies it, so the rim
 * becomes a saturated neon outline that blooms while the face stays solid.
 * Obstacles also get a cheap normal-based face shade, since being unlit they
 * would otherwise render every face identically and lose their 3D shape.
 *
 * Both tunnel materials breathe: a few lines in the vertex shader push every
 * wall block outward along its own radius by `breathOffset`, so the tube
 * swells and settles with no per-frame work on the CPU beyond three uniforms.
 */

import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RGBAFormat,
  UnsignedByteType,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { TUNNEL } from '../config/TunnelConfig';
import { VISUAL } from '../config/VisualConfig';

export interface MaterialSet {
  readonly tunnel: MeshStandardMaterial;
  readonly tunnelAccent: MeshBasicMaterial;
  readonly obstacle: MeshBasicMaterial;
}

const EDGE_TEXTURE_SIZE = 128;
/** Full-brightness rim width, in texels. */
const EDGE_RIM = 7;
/** Texels over which the rim fades into the face. */
const EDGE_FALLOFF = 5;
/** Distance from the edge of the inner bezel line, in texels. */
const EDGE_BEZEL = 17;
/** Spacing of the faint grid across the face, in texels. */
const EDGE_GRID = 32;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Antialiased line of roughly one and a half texels centred on `distance` 0. */
function line(distance: number): number {
  return 1 - smoothstep(0.25, 1.25, Math.abs(distance));
}

/**
 * Builds the voxel edge texture: a white rim with a soft inner falloff, an
 * inset bezel line and a faint grid, over a face at OBSTACLE_FACE_INTERIOR.
 * Nothing is darker than that interior, which is the value the contrast test
 * holds the obstacle palette to. The data is linear (no colour space), so the
 * factors multiply the instance colour exactly.
 */
export function createVoxelEdgeTexture(): DataTexture {
  const size = EDGE_TEXTURE_SIZE;
  const interior = VISUAL.OBSTACLE_FACE_INTERIOR;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const edge = Math.min(px, size - px, py, size - py);

      const rim = 1 - smoothstep(EDGE_RIM, EDGE_RIM + EDGE_FALLOFF, edge);
      const bezel = line(edge - EDGE_BEZEL);
      // Grid lines stop short of the bezel so the frame reads as one border.
      const gridX = line(((px + EDGE_GRID / 2) % EDGE_GRID) - EDGE_GRID / 2);
      const gridY = line(((py + EDGE_GRID / 2) % EDGE_GRID) - EDGE_GRID / 2);
      const grid = edge > EDGE_BEZEL + 2 ? Math.max(gridX, gridY) : 0;

      let value = interior;
      value = Math.max(value, interior + (0.95 - interior) * bezel);
      value = Math.max(value, interior + (0.91 - interior) * grid);
      value = interior + (1 - interior) * rim + (value - interior) * (1 - rim);

      const byte = Math.round(Math.min(1, value) * 255);
      const i = (y * size + x) * 4;
      data[i] = byte;
      data[i + 1] = byte;
      data[i + 2] = byte;
      data[i + 3] = 255;
    }
  }

  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // Side faces are seen at grazing angles at speed; a little anisotropy keeps
  // their rims from smearing into the face. Clamped to what the GPU supports.
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const edgeTexture = createVoxelEdgeTexture();

/** Formats a number as a GLSL float literal. */
function glslFloat(value: number): string {
  return value.toFixed(4);
}

/**
 * Normal-based face shading for the unlit obstacle material. The camera-facing
 * face stays at full brightness; side faces drop to OBSTACLE_SIDE_SHADE, with
 * faces pointing up in view space a little lighter and those pointing down a
 * little darker, so rotation stays legible.
 *
 * Obstacle instance matrices are translation and scale only, so the instance
 * matrix keeps a box normal on its axis and a normalise is enough; no inverse
 * transpose is needed.
 */
function applyFaceShading(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vFaceShade;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
vec3 faceNormal = normal;
#ifdef USE_INSTANCING
faceNormal = mat3( instanceMatrix ) * faceNormal;
#endif
faceNormal = normalize( normalMatrix * faceNormal );
vFaceShade = clamp(
  mix( ${glslFloat(VISUAL.OBSTACLE_SIDE_SHADE)}, 1.0, max( faceNormal.z, 0.0 ) ) +
    ${glslFloat(VISUAL.OBSTACLE_TOP_LIFT)} * faceNormal.y,
  0.0,
  1.0
);`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vFaceShade;')
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vFaceShade;');
}

const TAU = Math.PI * 2;

/**
 * Uniforms the tunnel's breathing reads, shared by both tunnel materials.
 * `uBreathPhase` folds run time and distance together on the CPU, in double
 * precision, so the shader only ever sees a small angle.
 */
export const BREATH_UNIFORMS = {
  uBreathPhase: { value: 0 },
  uBreathWaveNumber: { value: TAU / TUNNEL.BREATH_WAVELENGTH },
  uBreathAmplitude: { value: TUNNEL.BREATH_AMPLITUDE },
};

/**
 * Sets the breath for this frame. A block at camera-space depth `z` sits at
 * `distance - z` along the tube, so `breathOffset(time, distance - z)` equals
 * `amplitude (1 - cos(phase - k z)) / 2` with the phase computed here.
 * `amplitude` may be lowered (to zero for reduced motion), never raised.
 */
export function setTunnelBreath(time: number, distance: number, amplitude: number): void {
  const phase = (TAU * time) / TUNNEL.BREATH_PERIOD + (TAU * distance) / TUNNEL.BREATH_WAVELENGTH;
  BREATH_UNIFORMS.uBreathPhase.value = ((phase % TAU) + TAU) % TAU;
  BREATH_UNIFORMS.uBreathAmplitude.value = Math.min(Math.max(amplitude, 0), TUNNEL.BREATH_AMPLITUDE);
}

/**
 * Moves each tunnel block outward along its own radius. The block's centre is
 * the instance matrix's translation; the shift is computed in the segment's
 * space and taken back into the block's rotated, scaled frame (rotation about
 * Z and uniform scale, so the inverse is the transpose over the scale squared).
 * Only a translation, so normals and lighting are untouched.
 */
export function applyBreathing(shader: WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, BREATH_UNIFORMS);
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
uniform float uBreathPhase;
uniform float uBreathWaveNumber;
uniform float uBreathAmplitude;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
#ifdef USE_INSTANCING
{
  vec3 breathOrigin = instanceMatrix[3].xyz;
  float breathRadius = length( breathOrigin.xy );
  if ( breathRadius > 0.0 ) {
    float breathZ = ( modelMatrix * vec4( breathOrigin, 1.0 ) ).z;
    float breath = 0.5 * uBreathAmplitude * ( 1.0 - cos( uBreathPhase - uBreathWaveNumber * breathZ ) );
    mat3 breathBasis = mat3( instanceMatrix );
    vec3 breathShift = vec3( breathOrigin.xy * ( breath / breathRadius ), 0.0 );
    transformed += transpose( breathBasis ) * breathShift / dot( breathBasis[ 0 ], breathBasis[ 0 ] );
  }
}
#endif`,
    );
}

/** [PRD 24] Tunnel blocks are matte, roughness around 0.7-0.9. */
const tunnel = new MeshStandardMaterial({
  color: 0xffffff,
  // A touch of metalness catches the moving point lights as a brushed sheen.
  roughness: 0.75,
  metalness: 0.12,
  fog: true,
});
tunnel.onBeforeCompile = applyBreathing;

const tunnelAccent = new MeshBasicMaterial({
  color: 0xffffff,
  map: edgeTexture,
  fog: true,
  toneMapped: false,
});
tunnelAccent.onBeforeCompile = applyBreathing;

const obstacle = new MeshBasicMaterial({
  color: 0xffffff,
  map: edgeTexture,
  fog: true,
  toneMapped: false,
});
obstacle.onBeforeCompile = applyFaceShading;

export const MATERIALS: MaterialSet = { tunnel, tunnelAccent, obstacle };

/** Distinct material instances in play. Asserted against the budget. */
export const MATERIAL_COUNT = 3;

export function disposeMaterials(): void {
  tunnel.dispose();
  tunnelAccent.dispose();
  obstacle.dispose();
  edgeTexture.dispose();
}
