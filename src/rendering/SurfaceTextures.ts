/**
 * VOIDRUSH — baked surface detail.
 *
 * One tileable square of armoured hull, drawn by the GPU once at start-up:
 * irregular plates with bevelled seams, bolts, vents, recesses, scratches and
 * worn paint. No image files are downloaded, and at run time a surface costs
 * two texture reads however rich it looks.
 *
 *   A: normal.xy, ambient occlusion, roughness
 *   B: plate tone, paint wear, indicator lights, plate id
 *
 * Render targets do not survive a lost WebGL context, so `bake` is called again
 * when one is restored.
 */

import {
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { SHARED_UNIFORMS } from './Shading';

const SIZE = 1024;
/** World units covered by one tile of the texture. */
export const PANEL_TILE = 16;

const BAKE_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform float uOutput;
const float TILE = ${PANEL_TILE.toFixed(1)};

float hash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
/** Value noise that repeats every 'period' cells. */
float noise( vec2 p, float period ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  vec2 j = mod( i + 1.0, period );
  i = mod( i, period );
  return mix(
    mix( hash( i ), hash( vec2( j.x, i.y ) ), f.x ),
    mix( hash( vec2( i.x, j.y ) ), hash( j ), f.x ), f.y );
}
float fbm( vec2 uv, float period ) {
  float sum = 0.0, amp = 0.5;
  for ( int i = 0; i < 5; i ++ ) {
    sum += amp * noise( uv * period, period );
    period *= 2.0;
    amp *= 0.5;
  }
  return sum;
}

struct Plate { vec2 lo; vec2 hi; float id; };

/** Recursively splits the tile into irregular plates. */
Plate plateAt( vec2 uv ) {
  vec2 lo = vec2( 0.0 ), hi = vec2( 1.0 );
  float id = 0.37;
  for ( int i = 0; i < 7; i ++ ) {
    vec2 size = hi - lo;
    float r = hash( vec2( id * 91.7, float( i ) + 3.1 ) );
    if ( max( size.x, size.y ) < 0.13 || ( i > 3 && r < 0.3 ) ) continue;
    float cut = floor( mix( 0.34, 0.66, hash( vec2( id * 57.3, float( i ) ) ) ) * 16.0 + 0.5 ) / 16.0;
    bool wide = size.x > size.y;
    float at = wide ? lo.x + size.x * cut : lo.y + size.y * cut;
    bool low = ( wide ? uv.x : uv.y ) < at;
    if ( wide ) { if ( low ) hi.x = at; else lo.x = at; }
    else { if ( low ) hi.y = at; else lo.y = at; }
    id = hash( vec2( id * 131.3, low ? 1.7 : 8.3 ) + float( i ) );
  }
  return Plate( lo, hi, id );
}

/** Height of the surface, and the distance to its plate's edge in world units. */
float height( vec2 uv, out float edge, out Plate plate ) {
  uv = fract( uv );
  plate = plateAt( uv );
  vec2 d = min( uv - plate.lo, plate.hi - uv ) * TILE;
  vec2 size = ( plate.hi - plate.lo ) * TILE;
  edge = min( d.x, d.y );
  float kind = fract( plate.id * 7.31 );
  float h = smoothstep( 0.02, 0.1, edge ) * ( 0.75 + 0.25 * fract( plate.id * 3.7 ) );

  if ( kind > 0.8 && min( size.x, size.y ) > 0.9 ) {
    // Vent: a recess with angled slats.
    float inside = smoothstep( 0.24, 0.3, edge );
    float along = size.x > size.y ? ( uv.x - plate.lo.x ) : ( uv.y - plate.lo.y );
    float slat = fract( along * TILE * 2.6 );
    h -= inside * ( 0.75 - 0.6 * slat );
  } else if ( kind < 0.24 ) {
    // A second plate laid on the first.
    h += 0.35 * smoothstep( 0.3, 0.37, edge );
  } else if ( kind < 0.42 ) {
    h -= 0.4 * smoothstep( 0.26, 0.32, edge );
  }
  // Bolts near the corners of the larger plates.
  if ( min( size.x, size.y ) > 1.1 ) {
    float bolt = length( d - 0.2 );
    h += 0.4 * smoothstep( 0.085, 0.055, bolt ) - 0.25 * smoothstep( 0.03, 0.018, bolt );
  }
  return h;
}

void main() {
  float edge; Plate plate;
  float h = height( vUv, edge, plate );
  float grime = fbm( vUv, 6.0 );
  float fine = fbm( vUv + 0.37, 48.0 );
  // Long, thin scratches running both ways.
  float scratch = smoothstep( 0.78, 0.9, noise( vUv * vec2( 14.0, 420.0 ), 420.0 ) )
    * smoothstep( 0.5, 0.75, noise( vUv * 11.0 + 3.0, 11.0 ) );
  float wear = smoothstep( 0.56, 0.76, fine + 0.3 * smoothstep( 0.2, 0.03, edge ) + 0.18 * ( grime - 0.5 ) );
  wear = max( wear * step( 0.04, edge ), scratch * 0.8 );

  if ( uOutput < 0.5 ) {
    float e = 1.0 / ${SIZE.toFixed(1)};
    float unused; Plate p2;
    float hx = height( vUv + vec2( e, 0.0 ), unused, p2 ) - height( vUv - vec2( e, 0.0 ), unused, p2 );
    float hy = height( vUv + vec2( 0.0, e ), unused, p2 ) - height( vUv - vec2( 0.0, e ), unused, p2 );
    vec3 n = normalize( vec3( -hx * 1.5, -hy * 1.5, 1.0 ) );
    n.xy += ( vec2( fine, fbm( vUv + 0.71, 48.0 ) ) - 0.5 ) * 0.07;
    float ao = mix( 0.4, 1.0, smoothstep( 0.0, 0.12, edge ) ) * mix( 0.55, 1.0, smoothstep( 0.0, 0.9, h ) );
    float rough = 0.34 + 0.34 * grime + 0.14 * fract( plate.id * 5.9 ) - 0.12 * wear;
    gl_FragColor = vec4( n.xy * 0.5 + 0.5, ao, clamp( rough, 0.12, 0.95 ) );
  } else {
    float tone = 0.55 + 0.4 * fract( plate.id * 11.3 ) - 0.35 * ( 0.6 - grime ) * smoothstep( 0.8, 0.0, edge );
    // Rows of small indicator windows on a few plates.
    vec2 cell = fract( vUv * TILE * vec2( 2.0, 4.0 ) );
    vec2 cellId = floor( vUv * TILE * vec2( 2.0, 4.0 ) );
    float lit = step( 0.62, fract( plate.id * 17.9 ) ) * step( 0.6, hash( cellId ) )
      * step( 0.3, edge ) * step( 0.2, cell.x ) * step( cell.x, 0.8 ) * step( 0.36, cell.y ) * step( cell.y, 0.64 );
    gl_FragColor = vec4( clamp( tone, 0.0, 1.0 ), wear, lit, plate.id );
  }
}
`;

function createTarget(anisotropy: number): WebGLRenderTarget {
  return new WebGLRenderTarget(SIZE, SIZE, {
    format: RGBAFormat,
    type: UnsignedByteType,
    wrapS: RepeatWrapping,
    wrapT: RepeatWrapping,
    magFilter: LinearFilter,
    minFilter: LinearMipmapLinearFilter,
    generateMipmaps: true,
    anisotropy,
    depthBuffer: false,
  });
}

export class SurfaceTextures {
  private readonly a: WebGLRenderTarget;
  private readonly b: WebGLRenderTarget;
  private readonly renderer: WebGLRenderer;

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
    // Walls are seen at grazing angles for their whole length.
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.a = createTarget(anisotropy);
    this.b = createTarget(anisotropy);
    SHARED_UNIFORMS.uPanelA.value = this.a.texture;
    SHARED_UNIFORMS.uPanelB.value = this.b.texture;
    this.bake();
  }

  /** Draws both textures. Takes a few milliseconds, once. */
  bake(): void {
    const material = new ShaderMaterial({
      uniforms: { uOutput: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: BAKE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    const scene = new Scene();
    scene.add(quad);
    const camera = new OrthographicCamera();
    const previous = this.renderer.getRenderTarget();
    for (const [index, target] of [this.a, this.b].entries()) {
      material.uniforms['uOutput']!.value = index;
      this.renderer.setRenderTarget(target);
      this.renderer.render(scene, camera);
    }
    this.renderer.setRenderTarget(previous);
    quad.geometry.dispose();
    material.dispose();
  }

  dispose(): void {
    this.a.dispose();
    this.b.dispose();
  }
}
