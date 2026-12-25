/**
 * VOIDRUSH — the surface shaders.
 *
 * Every material shares the lighting model in Shading.ts and the baked detail
 * in SurfaceTextures.ts; what differs is where vertices go and what a surface
 * is made of. Colours come from uniforms, so a palette cross-fade costs nothing
 * and never rebuilds a mesh.
 *
 * An obstacle part's role picks its finish:
 *   primary   painted armour, worn to bare metal at the edges
 *   secondary dark machined steel
 *   hazard    diagonal warning stripes
 *   accent    glowing edge of an opening
 *   bonus     glowing edge of the harder, better-paid opening
 */

import {
  AdditiveBlending,
  Color,
  CustomBlending,
  DoubleSide,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  type IUniform,
} from 'three';
import { WORLD } from '../config/GameConfig';
import { TUNNEL } from '../config/TunnelConfig';
import { VISUAL } from '../config/VisualConfig';
import type { PartRole } from '../types';
import { HULL_PART, HULL_TILE } from './Geometries';
import { FRAGMENT_COMMON, SHARED_UNIFORMS, VERTEX_COMMON, glslFloat } from './Shading';
import { PANEL_TILE } from './SurfaceTextures';

const SHARED = SHARED_UNIFORMS as unknown as Record<string, IUniform>;
const TILE = glslFloat(PANEL_TILE);

/** Role numbers as the obstacle shader reads them. */
export const ROLE_INDEX: Readonly<Record<PartRole, number>> = Object.freeze({
  primary: 0,
  secondary: 1,
  hazard: 2,
  accent: 3,
  bonus: 4,
});

/* ------------------------------------------------------------------ *
 * Obstacles
 * ------------------------------------------------------------------ */

/**
 * Instance attributes: iOffset (part centre), iSize (box half-extents, or ring
 * outer radius, inner radius, half-depth) and iLook (cos, sin of the part's
 * own rotation, role, seed).
 */
const OBSTACLE_VERTEX = /* glsl */ `
attribute vec3 aInset;
attribute vec3 iOffset;
attribute vec3 iSize;
attribute vec4 iLook;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec2 vUv;
varying vec2 vLook;
varying float vStripe;

void main() {
  vec3 local;
  vec3 n;
  vec3 t;
#ifdef RING
  float ri = iSize.y;
  float ro = iSize.x;
  float bevel = min( 0.14, 0.3 * min( ro - ri, iSize.z ) );
  float inner = step( position.y, 0.5 );
  float r = mix( ro - aInset.x * bevel, ri + aInset.x * bevel * step( 0.001, ri ), inner );
  vec2 dir = vec2( cos( position.x ), sin( position.x ) );
  local = vec3( dir * r, position.z * iSize.z - aInset.y * bevel );
  n = vec3( dir * normal.x, normal.z );
  t = vec3( -dir.y, dir.x, 0.0 );
  float mid = 0.5 * ( ri + ro );
  // Whole numbers of texture tiles and stripes round the ring, so both close.
  float tiles = max( 1.0, floor( mid * 6.2832 / ${TILE} + 0.5 ) );
  float around = position.x / 6.2832;
  vec2 polar = vec2( around * tiles * ${TILE}, abs( normal.z ) > 0.5 ? -r : -local.z );
  // Wide plates take the flat mapping; narrow bands wrap round.
  float flatMap = step( iLook.z, 0.5 ) * step( 0.9, normal.z );
  vUv = mix( polar, local.xy + iOffset.xy, flatMap );
  t = mix( t, vec3( 1.0, 0.0, 0.0 ), flatMap );
  vStripe = around * max( 4.0, floor( mid * 6.2832 / 2.4 + 0.5 ) ) + r / 2.4;
#else
  float bevel = min( 0.14, 0.4 * min( min( iSize.x, iSize.y ), iSize.z ) );
  local = position * iSize - sign( position ) * aInset * bevel;
  n = normal;
  // Texture runs along the longer edge of a side face.
  t = abs( n.z ) > 0.5 ? vec3( 1.0, 0.0, 0.0 ) : normalize( vec3( -n.y, n.x, 0.0 ) );
  mat2 turn = mat2( iLook.x, iLook.y, -iLook.y, iLook.x );
  vec3 flatPos = local + vec3( iOffset.xy * turn, 0.0 );
  vUv = vec2( dot( flatPos, t ), dot( flatPos, cross( n, t ) ) );
  vStripe = ( flatPos.x + flatPos.y ) / 1.7;
  local.xy = turn * local.xy;
  n.xy = turn * n.xy;
  t.xy = turn * t.xy;
#endif
  vec4 world = modelMatrix * vec4( local + iOffset, 1.0 );
  vPos = world.xyz;
  vNormal = mat3( modelMatrix ) * n;
  vTangent = mat3( modelMatrix ) * t;
  vLook = iLook.zw;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const OBSTACLE_FRAGMENT = /* glsl */ `
${FRAGMENT_COMMON}
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec3 uBonus;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec2 vUv;
varying vec2 vLook;
varying float vStripe;

void main() {
  float haze = hazeAmount( vPos );
  vec3 n = normalize( vNormal );
  float role = vLook.x;
  vec3 spill = vec3( 0.0 );
  if ( role > 2.5 ) {
    vec3 glow = role > 3.5 ? uBonus : uAccent;
    if ( n.z > 0.3 ) {
      glow *= ${glslFloat(VISUAL.EDGE_GLOW)} * ( 0.3 + 0.7 * sq( n.z ) );
      gl_FragColor = vec4( applyHaze( glow, vPos, haze * 0.8 ), 1.0 );
      return;
    }
    // Only the rim is a lamp. The bore behind it is steel catching its light.
    role = 1.0;
    spill = glow * 0.14;
  }

  vec3 t = normalize( vTangent );
  vec2 uv = vUv / ${glslFloat(PANEL_TILE * 1.75)} + vec2( vLook.y, vLook.y * 3.7 );
  vec4 a = texture2D( uPanelA, uv );
  vec4 b = texture2D( uPanelB, uv );

  vec3 steel = mix( vec3( 0.30, 0.32, 0.35 ), uSecondary, 0.16 );
  // Deeper colour at the same brightness, which light and tone mapping wash out.
  vec3 paint = max( mix( vec3( dot( uPrimary, vec3( 0.21, 0.72, 0.07 ) ) ), uPrimary, 1.6 ), 0.0 );
  vec3 albedo;
  float metal;
  float rough = a.a;
  float relief = 1.0;
  if ( role < 0.5 ) {
    float worn = smoothstep( 0.55, 0.85, b.y );
    // More than one plate in four was never painted.
    float bareplate = step( 0.72, fract( b.a * 23.7 + vLook.y ) );
    albedo = mix( paint * ( 0.3 + 0.62 * b.x ), steel * ( 0.4 + 0.5 * b.x ), bareplate );
    albedo = mix( albedo, steel * 1.2, worn );
    metal = mix( mix( 0.15, 0.9, bareplate ), 0.95, worn );
    rough = mix( rough * 0.8, 0.3, worn );
  } else if ( role < 1.5 ) {
    albedo = steel * ( 0.45 + 0.5 * b.x );
    metal = 0.92;
    rough *= 0.72;
    relief = 0.7;
  } else {
    float w = fwidth( vStripe ) + 1e-4;
    float edge = abs( fract( vStripe ) - 0.5 );
    float stripe = mix( smoothstep( 0.25 - w, 0.25 + w, edge ), 0.5, smoothstep( 0.35, 0.9, w ) );
    float worn = smoothstep( 0.45, 0.8, b.y );
    albedo = mix( vec3( 0.018 ), paint * 0.8, stripe );
    albedo = mix( albedo, steel, worn * 0.7 );
    metal = 0.1 + 0.7 * worn;
    rough = 0.42 + 0.2 * b.x;
    relief = 0.35;
  }
  vec3 m = panelNormal( a, relief );
  vec3 bumped = normalize( t * m.x + cross( n, t ) * m.y + n * m.z );

  // Grounded where it meets the hull.
  float ao = mix( 1.0, a.b, relief ) * mix( 0.45, 1.0, smoothstep( 0.0, 5.0, WALL_R + 1.0 - length( vPos.xy ) ) );
  vec3 colour = shade( vPos, bumped, albedo, clamp( rough, 0.14, 1.0 ), metal, ao );
  // A floor of its own colour keeps every solid readable in the dark
  // stretches between light rings.
  colour += spill + albedo * ${glslFloat(VISUAL.OBSTACLE_SELF_LIGHT)} * ( 0.4 + 0.6 * max( n.z, 0.0 ) ) * ( 0.5 + 0.5 * ao );
  gl_FragColor = vec4( applyHaze( colour, vPos, haze * 0.92 ), 1.0 );
}
`;

/* ------------------------------------------------------------------ *
 * Tunnel
 * ------------------------------------------------------------------ */

/**
 * Instance attributes: iPlace (wrapped run position, near radius, far radius,
 * seed) and iShape (near roll, far roll, roughness, pattern).
 */
const HULL_VERTEX = /* glsl */ `
${VERTEX_COMMON}
attribute float aArc;
attribute float aPart;
attribute vec4 iPlace;
attribute vec4 iShape;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec2 vUv;
varying vec3 vWall;
varying float vPart;

void main() {
  float k = position.z / ${glslFloat(WORLD.SEGMENT_LENGTH)};
  float s = iPlace.x + position.z;
  float z = depthOf( iPlace.x ) - position.z;
  float radius = mix( iPlace.y, iPlace.z, k ) + breathAt( z );
  float angle = position.x + aArc / radius + mix( iShape.x, iShape.y, k );
  vec2 dir = vec2( cos( angle ), sin( angle ) );
  vec3 round = vec3( -dir.y, dir.x, 0.0 );
  vec3 inward = vec3( -dir, 0.0 );
  vPos = vec3( dir * ( radius - position.y ), z );
  vNormal = round * normal.x + inward * normal.y - vec3( 0.0, 0.0, normal.z );
  vTangent = normalize( round - vNormal * dot( round, vNormal ) + vec3( 1e-5 ) );
  vUv = vec2( uv.x, s );
  vWall = vec3( position.x + aArc / radius, iShape.w, iPlace.w );
  vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * vec4( vPos, 1.0 );
}
`;

/** Light of the wave that a catch, or a breaking shield, sends down the tunnel. */
const ENERGY_WAVE = /* glsl */ `
uniform vec3 uWaveTint;
uniform vec2 uWave;
vec3 energyWave( vec3 p ) {
  // Sharp at the front, with a tail behind it.
  float d = -p.z - uWave.x;
  float w = d > 0.0 ? 3.0 : 26.0;
  return uWaveTint * uWave.y * exp( -sq( d / w ) );
}
`;

const HULL_FRAGMENT = /* glsl */ `
${FRAGMENT_COMMON}
${ENERGY_WAVE}
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec2 vUv;
varying vec3 vWall;
varying float vPart;

void main() {
  float haze = hazeAmount( vPos );
  float part = floor( vPart + 0.5 );
  float s = vUv.y;

  if ( part == ${HULL_PART.RING_LIGHT}.0 ) {
    // Lamp modules with dark dividers.
    float cell = fract( vWall.x / 6.2832 * 32.0 );
    float w = fwidth( vWall.x / 6.2832 * 32.0 );
    float lamp = smoothstep( 0.03, 0.03 + w + 0.02, min( cell, 1.0 - cell ) );
    vec3 wave = energyWave( vPos );
    vec3 glow = ( uLight * ${glslFloat(VISUAL.RING_GLOW)} * max( 1.0 - dot( wave, vec3( 0.5 ) ), 0.25 ) + wave * 4.0 ) * mix( 0.12, 1.0, lamp );
    gl_FragColor = vec4( applyHaze( glow, vPos, haze ), 1.0 );
    return;
  }
  if ( part == ${HULL_PART.STRIP_LIGHT}.0 ) {
    float cell = fract( s / 3.75 );
    float w = fwidth( s / 3.75 );
    float lamp = mix( smoothstep( 0.05, 0.06 + w, min( cell, 1.0 - cell ) ), 0.88, smoothstep( 0.2, 0.7, w ) );
    // A slow pulse of brightness runs down the rails.
    float pulse = 0.75 + 0.5 * exp( -sq( ( fract( s / 180.0 + uTime * 0.12 ) - 0.5 ) * 9.0 ) );
    vec3 glow = ( uStrip * ${glslFloat(VISUAL.STRIP_GLOW)} * pulse + energyWave( vPos ) * 4.0 ) * lamp;
    gl_FragColor = vec4( applyHaze( glow, vPos, haze ), 1.0 );
    return;
  }

  // Each bay between ribs starts the texture somewhere new; the jump hides
  // behind the rib. 192 bays fit one wrap of the run distance.
  float bay = mod( floor( ( s - 7.5 ) / 15.0 ), 192.0 );
  float r1 = hash11( bay + 1.7 );
  vec2 uv = vUv / ${glslFloat(HULL_TILE)} + vec2( r1 * 7.0, hash11( bay + 9.2 ) );
  vec4 a = texture2D( uPanelA, uv );
  vec4 b = texture2D( uPanelB, uv );
  vec3 n = normalize( vNormal );
  vec3 t = normalize( vTangent );

  vec3 bare = vec3( 0.36, 0.37, 0.39 );
  vec3 albedo;
  vec3 glow = vec3( 0.0 );
  float metal = 0.55;
  float rough = a.a;
  float relief = 1.0;
  float ao = a.b;
  if ( part == ${HULL_PART.SHELL}.0 ) {
    float tone = b.x * ( 0.82 + 0.3 * r1 );
    float pattern = floor( vWall.y + 0.5 );
    float toRib = abs( fract( s / 15.0 ) - 0.5 ) * 15.0;
    float eighth = abs( fract( vWall.x / 0.785398 + 0.5 ) - 0.5 ) * 0.785398 * WALL_R;
    float painted = 0.0;
    if ( pattern == 1.0 ) painted = step( 1.9, toRib ) * step( toRib, 3.1 );
    else if ( pattern == 2.0 ) painted = step( 2.2, eighth ) * step( eighth, 3.0 );
    else if ( pattern == 3.0 ) tone *= 0.62 + 0.55 * step( 0.5, fract( bay * 0.5 ) );
    albedo = uWall * tone;
    albedo = mix( albedo, uStrip * 0.55, painted * 0.75 );
    albedo = mix( albedo, bare, b.y * 0.55 );
    metal = mix( 0.45, 0.95, b.y );
    glow = uStrip * b.z * 2.2 * step( 0.72, hash11( bay + floor( vWall.x * 3.0 ) ) );
    // The wave washes over the panels and catches in their windows.
    glow += energyWave( vPos ) * ( 0.10 + 0.25 * b.x * a.b + 1.6 * b.z );
    // Contact shadow where ribs, rings and rails stand on the shell.
    ao *= mix( 0.35, 1.0, smoothstep( 0.8, 3.4, toRib ) ) * mix( 0.5, 1.0, smoothstep( 1.0, 2.6, eighth ) );
  } else if ( part == ${HULL_PART.PIPE}.0 ) {
    float band = step( 0.86, fract( s / 7.5 ) );
    albedo = mix( vec3( 0.24, 0.25, 0.27 ), uWall * 0.5, band );
    metal = 0.95;
    rough = 0.26 + 0.25 * band;
    relief = 0.12;
    ao = 0.85;
  } else {
    albedo = mix( uWall * 0.42, bare, 0.35 + 0.4 * b.y ) * ( 0.55 + 0.5 * b.x );
    metal = 0.9;
    rough *= 0.8;
    relief = 0.55;
    ao = mix( 1.0, ao, 0.6 );
  }
  vec3 m = panelNormal( a, relief );
  vec3 bumped = normalize( t * m.x + cross( n, t ) * m.y + n * m.z );
  vec3 colour = shade( vPos, bumped, albedo, clamp( rough, 0.14, 1.0 ), metal, ao ) + glow;
  gl_FragColor = vec4( applyHaze( colour, vPos, haze ), 1.0 );
}
`;

/**
 * Machinery. Instance attributes: iPlace (angle, wrapped run position, hull
 * radius, height) and iSize (half-width, half-length, tint). Uses the bevelled
 * box: its x runs round the ring, its y along the tube, its z inward.
 */
const FITTING_VERTEX = /* glsl */ `
${VERTEX_COMMON}
attribute vec3 aInset;
attribute vec4 iPlace;
attribute vec3 iSize;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec2 vUv;
varying vec2 vLook;

void main() {
  float z = depthOf( iPlace.y );
  vec3 size = vec3( iSize.xy, 1.0 );
  vec3 local = position * size - sign( position ) * aInset * min( 0.12, iPlace.w * 0.3 );
  // The inner face stands iPlace.w above the hull; the base is sunk into it.
  float height = position.z > 0.0 ? iPlace.w + local.z - 1.0 : -0.6;
  float radius = iPlace.z + breathAt( z - local.y );
  vec2 dir = vec2( cos( iPlace.x ), sin( iPlace.x ) );
  vec3 round = vec3( -dir.y, dir.x, 0.0 );
  vec3 inward = vec3( -dir, 0.0 );
  vec3 along = vec3( 0.0, 0.0, -1.0 );
  vPos = vec3( dir * ( radius - height ), z ) + round * local.x + along * local.y;
  vNormal = round * normal.x + along * normal.y + inward * normal.z;
  vec3 t = abs( normal.z ) > 0.5 ? round : ( abs( normal.y ) > 0.5 ? round : along );
  vTangent = normalize( t - vNormal * dot( t, vNormal ) );
  vUv = abs( normal.z ) > 0.5 ? local.xy : vec2( local.x + local.y, height );
  vLook = vec2( iSize.z, height / max( iPlace.w, 0.1 ) );
  gl_Position = projectionMatrix * viewMatrix * vec4( vPos, 1.0 );
}
`;

const FITTING_FRAGMENT = /* glsl */ `
${FRAGMENT_COMMON}
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec2 vUv;
varying vec2 vLook;

void main() {
  vec2 uv = vUv / ${TILE} * 1.6 + vec2( vLook.x * 13.0, vLook.x * 5.3 );
  vec4 a = texture2D( uPanelA, uv );
  vec4 b = texture2D( uPanelB, uv );
  vec3 n = normalize( vNormal );
  vec3 t = normalize( vTangent );
  vec3 m = panelNormal( a, 0.9 );
  vec3 bumped = normalize( t * m.x + cross( n, t ) * m.y + n * m.z );
  vec3 albedo = mix( uWall * ( 0.3 + 0.7 * fract( vLook.x * 7.0 ) ), vec3( 0.3 ), 0.3 + 0.5 * b.y ) * ( 0.5 + 0.6 * b.x );
  float ao = a.b * mix( 0.35, 1.0, clamp( vLook.y, 0.0, 1.0 ) );
  vec3 colour = shade( vPos, bumped, albedo, clamp( a.a * 0.9, 0.16, 1.0 ), 0.75, ao );
  colour += uStrip * b.z * 2.2;
  gl_FragColor = vec4( applyHaze( colour, vPos, hazeAmount( vPos ) ), 1.0 );
}
`;

/**
 * Dust caught in the lights, stretched into streaks by speed. iPlace is
 * (angle, wrapped run position, radius, brightness). Streaks stay outside the
 * reachable box, so they never cross the view of an opening.
 */
const STREAK_VERTEX = /* glsl */ `
uniform float uStreakDistance;
uniform float uStreakLength;
uniform float uStreakWidth;
uniform float uStreakRainbow;
uniform vec3 uStreakA;
uniform vec3 uStreakB;
attribute vec4 iPlace;
varying float vAlpha;
varying vec3 vColour;

void main() {
  const float SPAN = 160.0;
  float z = 4.0 - mod( iPlace.y - uStreakDistance, SPAN );
  vec2 dir = vec2( cos( iPlace.x ), sin( iPlace.x ) );
  vec2 across = vec2( -dir.y, dir.x );
  vec3 p = vec3( dir * iPlace.z + across * position.x * 0.018 * uStreakWidth, z - position.z * uStreakLength );
  vec3 rainbow = 0.5 + 0.5 * cos( iPlace.x + vec3( 0.0, 2.0944, 4.1888 ) );
  vColour = mix( mix( uStreakA, uStreakB, step( 0.5, fract( iPlace.y * 7.31 ) ) ), rainbow * rainbow, uStreakRainbow );
  vAlpha = iPlace.w * smoothstep( -SPAN, -SPAN * 0.4, z ) * smoothstep( 0.0, -14.0, z );
  gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}
`;

const STREAK_FRAGMENT = /* glsl */ `
uniform vec3 uLight;
uniform float uStreakGlow;
uniform float uStreakTint;
varying float vAlpha;
varying vec3 vColour;
void main() {
  vec3 colour = mix( uLight, vColour, uStreakTint );
  gl_FragColor = vec4( colour * vAlpha * uStreakGlow * ${glslFloat(VISUAL.STREAK_GLOW)}, 1.0 );
}
`;

/**
 * Energy cells: gems turning on the spot, lit from within. iPlace is (x, y,
 * depth, size); iLook is (glow, spin speed, tilt, height); iTint is the
 * colour. Energy stands tall; debris is tilted and flat.
 */
const ENERGY_VERTEX = /* glsl */ `
uniform float uTime;
attribute vec4 iPlace;
attribute vec4 iLook;
attribute vec3 iTint;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTint;
varying float vGlow;

void main() {
  float spin = uTime * iLook.y + iPlace.w * 9.0;
  float c = cos( spin );
  float s = sin( spin );
  float ct = cos( iLook.z );
  float st = sin( iLook.z );
  mat3 turn = mat3( ct, st, 0.0, -st, ct, 0.0, 0.0, 0.0, 1.0 ) * mat3( c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c );
  vPos = turn * ( position * vec3( 1.0, iLook.w, 1.0 ) ) * iPlace.w + iPlace.xyz;
  vNormal = turn * normal;
  vGlow = iLook.x;
  vTint = iTint;
  gl_Position = projectionMatrix * viewMatrix * vec4( vPos, 1.0 );
}
`;

const ENERGY_FRAGMENT = /* glsl */ `
${FRAGMENT_COMMON}
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vTint;
varying float vGlow;

void main() {
  vec3 n = normalize( vNormal );
  float facing = max( dot( n, normalize( uCamera - vPos ) ), 0.0 );
  vec3 hot = mix( vTint, vec3( 1.0 ), 0.3 * pow( facing, 6.0 ) );
  vec3 colour = hot * vGlow * ( 0.25 + 0.95 * facing );
  gl_FragColor = vec4( applyHaze( colour, vPos, hazeAmount( vPos ) * 0.8 ), 1.0 );
}
`;

/**
 * Light around energy: halos, the rings that close on a cell in reach, and the
 * burst when one is caught. Camera-facing quads, added to the picture. iPlace
 * is (x, y, depth, half height), iLook is (kind, brightness, angle, stretch).
 * Kinds 2 and 3 also darken what is behind them, so the colour shows on any paint.
 * Kinds from 4 up are the power-ups' badges.
 */
const SPARK_VERTEX = /* glsl */ `
attribute vec4 iPlace;
attribute vec4 iLook;
attribute vec3 iTint;
varying vec2 vQuad;
varying vec2 vKind;
varying vec3 vTint;

void main() {
  vQuad = vec2( position.x, position.z * 2.0 - 1.0 );
  vKind = iLook.xy;
  vTint = iTint;
  vec2 q = vec2( vQuad.x * iLook.w, vQuad.y ) * iPlace.w;
  float c = cos( iLook.z );
  float s = sin( iLook.z );
  vec3 p = iPlace.xyz + vec3( c * q.x - s * q.y, s * q.x + c * q.y, 0.0 );
  gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}
`;

const SPARK_FRAGMENT = /* glsl */ `
float sq( float x ) { return x * x; }
varying vec2 vQuad;
varying vec2 vKind;
varying vec3 vTint;

/** 1 inside a shape whose signed distance is d, softened over one pixel. */
float fill( float d ) {
  float w = fwidth( d ) + 0.01;
  return 1.0 - smoothstep( -w, w, d );
}

/** The badge's symbol: a shield, a horseshoe magnet or a clock. */
float symbol( float kind, vec2 p ) {
  float x = abs( p.x );
  if ( kind < 4.5 ) {
    // Straight sides, drawn in to a point at the bottom.
    float side = p.y > 0.0 ? 0.62 : 0.62 * sqrt( max( 1.0 - sq( p.y / 0.82 ), 0.0 ) );
    float body = fill( max( x - side, p.y - 0.62 - 0.12 * ( 0.62 - x ) ) );
    float inside = fill( max( x - side + 0.2, p.y - 0.44 ) );
    return body - 0.65 * inside * step( 0.0, p.x );
  }
  if ( kind < 5.5 ) {
    float across = p.y > -0.05 ? x : length( p - vec2( 0.0, -0.05 ) );
    float bend = fill( max( abs( across - 0.45 ) - 0.2, p.y - 0.68 ) );
    // A gap below the two tips.
    return bend * ( 1.0 - fill( abs( p.y - 0.3 ) - 0.05 ) );
  }
  float face = fill( abs( length( p ) - 0.6 ) - 0.09 );
  float hands = max(
    fill( max( x - 0.07, abs( p.y - 0.18 ) - 0.22 ) ),
    fill( max( abs( p.y ) - 0.07, abs( p.x - 0.14 ) - 0.2 ) )
  );
  return max( face, hands );
}

void main() {
  float r = length( vQuad );
  if ( vKind.x > 3.5 ) {
    // A dark disc with a bright rim, so the symbol reads on any paint.
    float disc = fill( r - 0.9 );
    float rim = fill( abs( r - 0.82 ) - 0.07 );
    float mark = symbol( vKind.x, vQuad / 0.68 );
    vec3 colour = vTint * ( 0.10 + 1.5 * rim ) + mix( vTint, vec3( 1.0 ), 0.75 ) * mark * 1.25;
    gl_FragColor = vec4( colour * disc * vKind.y, disc * min( vKind.y, 1.0 ) * 0.94 );
    return;
  }
  float edge = max( 1.0 - r, 0.0 );
  float shaded = step( 1.5, vKind.x );
  float light;
  float white;
  float shade;
  if ( vKind.x - 2.0 * shaded < 0.5 ) {
    // A soft glow with a hot middle.
    light = edge * edge;
    white = pow( edge, 5.0 ) * 0.8 * ( 1.0 - shaded );
    shade = smoothstep( 0.0, 0.55, edge ) * 0.72;
  } else {
    // A thin ring.
    float d = ( r - 0.86 ) / 0.07;
    light = exp( -d * d ) + 0.10 * edge * step( r, 0.86 );
    white = 0.15 * light;
    shade = exp( -d * d * 0.35 ) * 0.7;
  }
  gl_FragColor = vec4( ( vTint * light + vec3( white ) ) * vKind.y, shade * shaded * min( vKind.y * 2.0, 1.0 ) );
}
`;

export const STREAK_UNIFORMS = {
  uStreakDistance: { value: 0 },
  uStreakLength: { value: 1 },
  uStreakWidth: { value: 1 },
  uStreakGlow: { value: 1 },
  /** 0 takes the tunnel's own light, 1 the style's colours. */
  uStreakTint: { value: 0 },
  uStreakRainbow: { value: 0 },
  uStreakA: { value: new Color() },
  uStreakB: { value: new Color() },
};

/** The full material set. */
export const MATERIALS = Object.freeze({
  obstacleBox: new ShaderMaterial({
    uniforms: SHARED,
    vertexShader: OBSTACLE_VERTEX,
    fragmentShader: OBSTACLE_FRAGMENT,
  }),
  obstacleRing: new ShaderMaterial({
    uniforms: SHARED,
    defines: { RING: 1 },
    vertexShader: OBSTACLE_VERTEX,
    fragmentShader: OBSTACLE_FRAGMENT,
    side: DoubleSide,
  }),
  hull: new ShaderMaterial({
    uniforms: SHARED,
    vertexShader: HULL_VERTEX,
    fragmentShader: HULL_FRAGMENT,
    side: DoubleSide,
  }),
  fitting: new ShaderMaterial({
    uniforms: SHARED,
    vertexShader: FITTING_VERTEX,
    fragmentShader: FITTING_FRAGMENT,
    side: DoubleSide,
  }),
  streak: new ShaderMaterial({
    uniforms: { ...STREAK_UNIFORMS, uLight: SHARED_UNIFORMS.uLight },
    vertexShader: STREAK_VERTEX,
    fragmentShader: STREAK_FRAGMENT,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  }),
  energy: new ShaderMaterial({
    uniforms: SHARED,
    vertexShader: ENERGY_VERTEX,
    fragmentShader: ENERGY_FRAGMENT,
  }),
  spark: new ShaderMaterial({
    vertexShader: SPARK_VERTEX,
    fragmentShader: SPARK_FRAGMENT,
    // Adds its colour after taking away as much of the picture as its alpha says.
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  }),
});

export const MATERIAL_COUNT = Object.keys(MATERIALS).length;

/** Furthest a hull fixture stands inward, for the clearance test. */
export const HULL_PROTRUSION = Math.max(
  TUNNEL.RIB_HEIGHT,
  TUNNEL.COLLAR_HEIGHT,
  TUNNEL.RAIL_HEIGHT,
  TUNNEL.PIPE_HEIGHT,
);

export function disposeMaterials(): void {
  for (const material of Object.values(MATERIALS)) material.dispose();
}
