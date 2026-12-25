/**
 * VOIDRUSH — the lighting model every surface shares.
 *
 * The tunnel lights itself. Glowing rings sit at a fixed pitch along the tube
 * and four strips run down its diagonals, and because their layout is known
 * exactly, the shaders evaluate them in closed form instead of using light
 * objects:
 *
 *  - diffuse light comes from the two nearest rings plus a headlight carried by
 *    the player, so an obstacle is lit in passing by each ring it goes by;
 *  - reflections follow the mirrored view ray to where it meets the round wall
 *    and look up which lights are there. That gives metal sharp, moving,
 *    parallax-correct highlights for a few dozen instructions, with no
 *    environment map and no extra passes;
 *  - distance fades into coloured haze, brighter around the rings.
 *
 * All colours are linear and unclamped. Exposure and tone mapping happen once,
 * in post-processing.
 */

import { Color, Vector2, Vector3 } from 'three';
import { RENDER } from '../config/GameConfig';
import { TUNNEL } from '../config/TunnelConfig';
import { VISUAL } from '../config/VisualConfig';
import type { ResolvedPalette } from './Palettes';

const TAU = Math.PI * 2;

/**
 * Uniforms the tunnel's breathing reads. `uBreathPhase` folds run time and
 * distance together on the CPU, in double precision, so the shader only ever
 * sees a small angle.
 */
export const BREATH_UNIFORMS = {
  uBreathPhase: { value: 0 },
  uBreathWaveNumber: { value: TAU / TUNNEL.BREATH_WAVELENGTH },
  uBreathAmplitude: { value: TUNNEL.BREATH_AMPLITUDE },
};

/**
 * Sets the breath for this frame. A wall point at camera-space depth `z` sits
 * at `distance - z` along the tube, so `breathOffset(time, distance - z)`
 * equals `amplitude (1 - cos(phase - k z)) / 2` with the phase computed here.
 * `amplitude` may be lowered (to zero for reduced motion), never raised.
 */
export function setTunnelBreath(time: number, distance: number, amplitude: number): void {
  const phase = (TAU * time) / TUNNEL.BREATH_PERIOD + (TAU * distance) / TUNNEL.BREATH_WAVELENGTH;
  BREATH_UNIFORMS.uBreathPhase.value = ((phase % TAU) + TAU) % TAU;
  BREATH_UNIFORMS.uBreathAmplitude.value = Math.min(Math.max(amplitude, 0), TUNNEL.BREATH_AMPLITUDE);
}

/**
 * One set of uniform objects referenced by every material, so a frame or a
 * palette change is a handful of writes whatever is on screen.
 */
export const SHARED_UNIFORMS = {
  ...BREATH_UNIFORMS,
  /** Run distance, wrapped to `TUNNEL.WRAP_LENGTH` so it stays precise. */
  uDistance: { value: 0 },
  uTime: { value: 0 },
  uCamera: { value: new Vector3() },
  /** Baked surface textures; see SurfaceTextures. */
  uPanelA: { value: null as unknown },
  uPanelB: { value: null as unknown },
  /** Wall paint, ring light, strip light and haze. */
  uWall: { value: new Color() },
  uLight: { value: new Color() },
  uStrip: { value: new Color() },
  uHaze: { value: new Color() },
  /** Obstacle paint, metal tint, opening edge and bonus edge. */
  uPrimary: { value: new Color() },
  uSecondary: { value: new Color() },
  uAccent: { value: new Color() },
  uBonus: { value: new Color(VISUAL.BONUS_COLOR) },
  /** The wave a catch sends down the wall: distance ahead and strength, and its colour. */
  uWave: { value: new Vector2(0, 0) },
  uWaveTint: { value: new Color(VISUAL.ENERGY_COLOR) },
  /** Fog start and end of the final fade that hides the spawn plane. */
  uFade: { value: new Vector2(RENDER.FOG_NEAR, RENDER.FOG_FAR) },
};

export type SharedUniforms = typeof SHARED_UNIFORMS;

export function applyPaletteUniforms(palette: ResolvedPalette): void {
  const u = SHARED_UNIFORMS;
  u.uWall.value.setHex(palette.wall);
  u.uLight.value.setHex(palette.light);
  u.uStrip.value.setHex(palette.tunnelAccent);
  u.uHaze.value.setHex(palette.haze);
  u.uPrimary.value.setHex(palette.obstaclePrimary);
  u.uSecondary.value.setHex(palette.obstacleSecondary);
  u.uAccent.value.setHex(palette.obstacleAccent);
}

/** Wraps a run distance into the range the shaders work in. */
export function wrapDistance(distance: number): number {
  const period = TUNNEL.WRAP_LENGTH;
  return ((distance % period) + period) % period;
}

/** Formats a number as a GLSL float literal. */
export function glslFloat(value: number): string {
  return value.toFixed(4);
}

const RADIUS = glslFloat((TUNNEL.RADIUS_START + TUNNEL.RADIUS_END) / 2);

/** Vertex helpers: where a run position sits now, and how far the wall has breathed. */
export const VERTEX_COMMON = /* glsl */ `
uniform float uDistance;
uniform float uBreathPhase;
uniform float uBreathWaveNumber;
uniform float uBreathAmplitude;

/** Camera-space depth of wrapped run position s. */
float depthOf( float s ) {
  const float W = ${glslFloat(TUNNEL.WRAP_LENGTH)};
  return mod( uDistance - s + 0.5 * W, W ) - 0.5 * W;
}
float breathAt( float z ) {
  return 0.5 * uBreathAmplitude * ( 1.0 - cos( uBreathPhase - uBreathWaveNumber * z ) );
}
`;

/** The shared lighting model. */
export const FRAGMENT_COMMON = /* glsl */ `
uniform float uDistance;
uniform float uTime;
uniform vec3 uCamera;
uniform sampler2D uPanelA;
uniform sampler2D uPanelB;
uniform vec3 uWall;
uniform vec3 uLight;
uniform vec3 uStrip;
uniform vec3 uHaze;
uniform vec2 uFade;

const float PI = 3.14159265;
const float RING_PITCH = ${glslFloat(TUNNEL.LIGHT_PITCH)};
const float RING_PHASE = ${glslFloat(TUNNEL.LIGHT_PHASE)};
const float WALL_R = ${RADIUS};

float sq( float x ) { return x * x; }
float hash11( float p ) { p = fract( p * 0.1031 ); p *= p + 33.33; p *= p + p; return fract( p ); }

/** Distance along the tube from run position s to the nearest light ring. */
float ringOffset( float s ) {
  return ( fract( ( s - RING_PHASE ) / RING_PITCH + 0.5 ) - 0.5 ) * RING_PITCH;
}

/** What a reflected ray sees: the lights on the round wall, blurred by roughness. */
vec3 reflectedTunnel( vec3 p, vec3 r, float rough ) {
  float a = dot( r.xy, r.xy ) + 1e-4;
  float b = dot( p.xy, r.xy );
  float c = min( dot( p.xy, p.xy ) - WALL_R * WALL_R, 0.0 );
  float t = min( ( -b + sqrt( max( b * b - a * c, 0.0 ) ) ) / a, 220.0 );
  vec3 h = p + r * t;
  float blur = 0.25 + rough * rough * ( 2.0 + t * 0.55 );

  float ringW = 0.7 + blur;
  float ring = ( 0.7 / ringW ) * exp( -sq( ringOffset( uDistance - h.z ) / ringW ) );
  // Four strips on the diagonals.
  vec2 q = abs( h.xy );
  float stripD = abs( q.x - q.y ) * 0.7071;
  float stripW = 0.4 + blur;
  float strip = ( 0.4 / stripW ) * exp( -sq( stripD / stripW ) );
  // The wall itself, brighter around each ring.
  float glow = exp( -sq( ringOffset( uDistance - h.z ) / 11.0 ) );
  vec3 wall = uWall * ( 0.05 + 0.22 * glow ) * uLight;

  float fade = exp( -t * 0.007 );
  return ( uLight * ring * 5.0 + uStrip * strip * 3.2 + wall ) * fade + uHaze * ( 1.0 - fade );
}

/** Light arriving at p on a surface facing n: haze fill, two rings, headlight. */
vec3 irradiance( vec3 p, vec3 n, vec3 v ) {
  vec3 sum = uHaze * 0.8 + uLight * 0.03;
  float s = uDistance - p.z;
  float k = floor( ( s - RING_PHASE ) / RING_PITCH );
  for ( int i = 0; i < 2; i ++ ) {
    float at = ( k + float( i ) ) * RING_PITCH + RING_PHASE;
    // The ring's light, gathered at a point part-way from the axis toward p.
    vec3 l = vec3( p.xy * 0.35, uDistance - at ) - p;
    float d2 = dot( l, l );
    float wrap = max( ( dot( n, l ) / sqrt( d2 + 0.01 ) + 0.35 ) / 1.35, 0.0 );
    sum += uLight * wrap * 150.0 / ( d2 + 90.0 );
  }
  float dist = length( uCamera - p );
  float head = max( dot( n, v ), 0.0 ) / ( 1.0 + sq( dist / 85.0 ) );
  sum += vec3( 1.0, 0.97, 0.92 ) * head * 0.8;
  return sum;
}

/** A metal/paint surface under all of the above. */
vec3 shade( vec3 p, vec3 n, vec3 albedo, float rough, float metal, float ao ) {
  vec3 v = normalize( uCamera - p );
  float ndv = max( dot( n, v ), 0.02 );
  vec3 f0 = mix( vec3( 0.045 ), albedo, metal );
  vec3 fresnel = f0 + ( max( vec3( 1.0 - rough ), f0 ) - f0 ) * pow( 1.0 - ndv, 5.0 );
  vec3 diffuse = albedo * ( 1.0 - 0.72 * metal ) * irradiance( p, n, v );
  vec3 mirror = reflectedTunnel( p, reflect( -v, n ), rough );
  // Headlight glint. The light sits at the eye, so the half vector is v.
  float a2 = sq( rough * rough ) + 1e-3;
  float ndf = a2 / ( PI * sq( ndv * ndv * ( a2 - 1.0 ) + 1.0 ) );
  float dist = length( uCamera - p );
  vec3 glint = f0 * min( ndf, 12.0 ) * 0.12 / ( 1.0 + sq( dist / 60.0 ) );
  return ( diffuse + glint ) * ao + mirror * fresnel * ( 0.35 + 0.65 * ao );
}

/** How much of a point at p is lost to haze. */
float hazeAmount( vec3 p ) {
  float d = max( -p.z, 0.0 );
  float f = 1.0 - exp( -pow( d / ${glslFloat(VISUAL.HAZE_DISTANCE)}, 1.5 ) );
  return max( f, smoothstep( uFade.x, uFade.y, d ) );
}

/** Haze over a surface, glowing where the line of sight passes a light ring. */
vec3 applyHaze( vec3 colour, vec3 p, float amount ) {
  float glow = exp( -sq( ringOffset( uDistance - p.z ) / 9.0 ) );
  return mix( colour, uHaze * ( 0.85 + 0.6 * glow ), amount );
}

/** Tangent-space normal from the baked panel texture. */
vec3 panelNormal( vec4 a, float strength ) {
  vec2 xy = ( a.xy * 2.0 - 1.0 ) * strength;
  return vec3( xy, sqrt( max( 1.0 - dot( xy, xy ), 0.05 ) ) );
}
`;
