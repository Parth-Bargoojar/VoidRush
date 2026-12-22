/**
 * VOIDRUSH — post-processing.
 *
 * The scene is drawn in linear, high-dynamic-range light with multisample
 * anti-aliasing, then bloomed, exposed and tone mapped here.
 *
 * [PRD 26] Bloom, vignette and colour grading are required; chromatic
 * aberration is optional and edge-only.
 *
 * [PRD 11] The same grading pass carries the collision feedback: a whole-screen
 * warp, channel split and desaturation after the hit-stop, then a fade toward
 * black that hands over to the results screen.
 *
 * The readability rule overrides everything here: if an effect would obscure an
 * upcoming obstacle it is reduced, in the order chromatic aberration, then
 * bloom, then vignette. `setReadabilityBudget` is how that ordering is applied,
 * and the automatic quality downgrade drives it when frames get expensive. The
 * collision feedback is exempt, because by then the run is already over.
 */

import {
  AdditiveBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import { IMPACT } from '../config/GameConfig';
import { QUALITY_BLOOM, QUALITY_SAMPLES, VISUAL } from '../config/VisualConfig';
import { clamp, lerp, smoothstep } from '../utils/MathUtils';
import type { QualityLevel } from '../types';

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`;

/** Keeps what is brighter than the threshold, easing in rather than cutting. */
const PREFILTER = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 uTexel;
vec3 bright( vec2 offset ) {
  vec3 c = min( texture2D( tInput, vUv + offset * uTexel ).rgb, vec3( 24.0 ) );
  float level = max( c.r, max( c.g, c.b ) );
  float over = max( level - ${VISUAL.BLOOM_THRESHOLD.toFixed(2)} * 0.5, 0.0 );
  over = min( over * over / ${(VISUAL.BLOOM_THRESHOLD * 2).toFixed(2)}, max( level - ${VISUAL.BLOOM_THRESHOLD.toFixed(2)} * 0.5, 0.0 ) );
  // Weighting by brightness stops single hot pixels from shimmering.
  return c * over / max( level, 1e-4 ) / ( 1.0 + 0.15 * level );
}
void main() {
  vec3 sum = bright( vec2( -1.0 ) ) + bright( vec2( 1.0, -1.0 ) ) + bright( vec2( -1.0, 1.0 ) ) + bright( vec2( 1.0 ) );
  gl_FragColor = vec4( sum * 0.25, 1.0 );
}
`;

const DOWNSAMPLE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 uTexel;
void main() {
  vec3 sum = texture2D( tInput, vUv ).rgb * 4.0;
  sum += texture2D( tInput, vUv - uTexel ).rgb;
  sum += texture2D( tInput, vUv + uTexel ).rgb;
  sum += texture2D( tInput, vUv + vec2( uTexel.x, -uTexel.y ) ).rgb;
  sum += texture2D( tInput, vUv + vec2( -uTexel.x, uTexel.y ) ).rgb;
  gl_FragColor = vec4( sum / 8.0, 1.0 );
}
`;

/** Drawn additively over the next level up, so each level keeps its own detail. */
const UPSAMPLE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 uTexel;
void main() {
  vec2 h = uTexel;
  vec3 sum = texture2D( tInput, vUv + vec2( -h.x * 2.0, 0.0 ) ).rgb;
  sum += texture2D( tInput, vUv + vec2( h.x * 2.0, 0.0 ) ).rgb;
  sum += texture2D( tInput, vUv + vec2( 0.0, h.y * 2.0 ) ).rgb;
  sum += texture2D( tInput, vUv + vec2( 0.0, -h.y * 2.0 ) ).rgb;
  sum += texture2D( tInput, vUv + vec2( -h.x, h.y ) ).rgb * 2.0;
  sum += texture2D( tInput, vUv + vec2( h.x, h.y ) ).rgb * 2.0;
  sum += texture2D( tInput, vUv + vec2( h.x, -h.y ) ).rgb * 2.0;
  sum += texture2D( tInput, vUv - h ).rgb * 2.0;
  gl_FragColor = vec4( sum / 12.0 * 0.85, 1.0 );
}
`;

/**
 * Everything that happens to the finished frame, in one pass: lens effects,
 * bloom, exposure, filmic tone mapping, grading and the impact effects. The
 * gameplay aberration and speed blur grow with the squared distance from the
 * centre, so the middle of the screen — where the next obstacle is — stays
 * clean while the run is live.
 */
const COMPOSITE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uSpeedBlur;
uniform float uVignette;
uniform float uSaturation;
uniform float uContrast;
uniform float uAberration;
uniform float uImpactAberration;
uniform float uImpactWarp;
uniform float uWarpFrequency;
uniform float uWarpPhase;
uniform float uDesaturate;
uniform float uFlash;
uniform float uFade;
uniform float uPulse;

/** ACES filmic curve (Stephen Hill's fit): bright light rolls off to white. */
vec3 filmic( vec3 c ) {
  const mat3 into = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 );
  const mat3 outOf = mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 );
  c = into * c;
  c = ( c * ( c + 0.0245786 ) - 0.000090537 ) / ( c * ( 0.983729 * c + 0.4329510 ) + 0.238081 );
  return clamp( outOf * c, 0.0, 1.0 );
}
vec3 toDisplay( vec3 c ) {
  return mix( c * 12.92, 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
}

void main() {
  vec2 centred = vUv - 0.5;
  float radius = dot( centred, centred );
  float dist = sqrt( radius );
  vec2 direction = dist > 1e-4 ? centred / dist : vec2( 0.0 );
  // Impact ripple: a radial wave pushing the image in and out from the centre.
  vec2 uv = vUv + direction * sin( dist * uWarpFrequency - uWarpPhase ) * uImpactWarp;

  vec3 colour;
  float split = uAberration * radius * dist + uImpactAberration;
  if ( split > 1e-5 ) {
    vec2 offset = direction * split;
    colour.r = texture2D( tScene, uv + offset ).r;
    colour.g = texture2D( tScene, uv ).g;
    colour.b = texture2D( tScene, uv - offset ).b;
  } else {
    colour = texture2D( tScene, uv ).rgb;
  }
  float smear = uSpeedBlur * smoothstep( 0.06, 0.4, radius );
  if ( smear > 1e-4 ) {
    float jitter = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    vec3 sum = colour;
    for ( int i = 1; i < 6; i ++ ) {
      sum += texture2D( tScene, uv - centred * smear * ( float( i ) - jitter ) / 5.0 ).rgb;
    }
    colour = sum / 6.0;
  }
  colour += texture2D( tBloom, uv ).rgb * uBloom;

  colour = toDisplay( filmic( max( colour, 0.0 ) * ${(VISUAL.EXPOSURE * 1.0).toFixed(3)} ) );

  float luma = dot( colour, vec3( 0.2126, 0.7152, 0.0722 ) );
  float saturation = uSaturation * ( 1.0 - uDesaturate ) * ( 1.0 + uPulse * ${VISUAL.OVERLOAD_PULSE_SATURATION.toFixed(3)} );
  colour = mix( vec3( luma ), colour, saturation );
  colour *= 1.0 + uPulse * ${VISUAL.OVERLOAD_PULSE_BRIGHTNESS.toFixed(3)};
  colour = ( colour - 0.5 ) * uContrast + 0.5;
  colour *= mix( 1.0, smoothstep( 0.8, 0.15, radius * 2.0 ), uVignette );
  colour += vec3( uFlash );
  colour *= 1.0 - uFade;
  // Half a level of noise hides banding in the dark haze.
  colour += ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5 ) / 255.0;
  gl_FragColor = vec4( colour, 1.0 );
}
`;

function pass(fragmentShader: string, additive = false): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { tInput: { value: null }, uTexel: { value: new Vector2() } },
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    ...(additive ? { blending: AdditiveBlending } : {}),
  });
}

function createTarget(samples: number, depthBuffer: boolean): WebGLRenderTarget {
  return new WebGLRenderTarget(1, 1, {
    format: RGBAFormat,
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
    depthBuffer,
    samples,
  });
}

const MAX_LEVELS = Math.max(...Object.values(QUALITY_BLOOM.levels));

export class PostProcessing {
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;
  private readonly camera: PerspectiveCamera;

  private readonly target: WebGLRenderTarget;
  /** The bloom chain, largest first. */
  private readonly levels: WebGLRenderTarget[] = [];
  private readonly prefilter = pass(PREFILTER);
  private readonly downsample = pass(DOWNSAMPLE);
  private readonly upsample = pass(UPSAMPLE, true);
  private readonly composite = new ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tBloom: { value: null },
      uBloom: { value: 0 },
      uSpeedBlur: { value: 0 },
      uVignette: { value: VISUAL.VIGNETTE_STRENGTH },
      uSaturation: { value: VISUAL.GRADE_SATURATION },
      uContrast: { value: VISUAL.GRADE_CONTRAST },
      uAberration: { value: 0 },
      uImpactAberration: { value: 0 },
      uImpactWarp: { value: 0 },
      uWarpFrequency: { value: VISUAL.IMPACT_WARP_FREQUENCY },
      uWarpPhase: { value: 0 },
      uDesaturate: { value: 0 },
      uFlash: { value: 0 },
      uFade: { value: 0 },
      uPulse: { value: 0 },
    },
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: COMPOSITE,
    depthTest: false,
    depthWrite: false,
  });
  private readonly quad = new Mesh(new PlaneGeometry(2, 2), this.composite);
  private readonly quadScene = new Scene();
  private readonly quadCamera = new OrthographicCamera();

  private bloomEnabled = true;
  private bloomActive = true;
  private bloomScale = 1;
  private effectsScale = 1;
  private readabilityBudget = 1;
  /** Difficulty × the Visual intensity setting, in [0, 1]. */
  private visualIntensity = 0;
  private quality: QualityLevel = 'high';
  private overloadPhase = 0;
  private overloadClock = 0;
  private width = 1;
  private height = 1;
  /** Zero for players who ask the OS for reduced motion. */
  private readonly motionScale: number;

  constructor(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: PerspectiveCamera,
    reducedMotion = false,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.motionScale = reducedMotion ? 0 : 1;
    this.target = createTarget(QUALITY_SAMPLES[this.quality], true);
    for (let i = 0; i < MAX_LEVELS; i += 1) this.levels.push(createTarget(0, false));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, Math.round(width * pixelRatio));
    this.height = Math.max(1, Math.round(height * pixelRatio));
    this.applySizes();
  }

  /** [TRD Quality Scaling] Lower levels use fewer samples and a cheaper bloom. */
  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    const samples = QUALITY_SAMPLES[quality];
    if (this.target.samples !== samples) {
      this.target.samples = samples;
      this.target.dispose();
    }
    this.applySizes();
    this.applyStrengths();
  }

  private applySizes(): void {
    this.target.setSize(this.width, this.height);
    let scale: number = QUALITY_BLOOM.resolution[this.quality];
    for (const level of this.levels) {
      level.setSize(
        Math.max(1, Math.round(this.width * scale)),
        Math.max(1, Math.round(this.height * scale)),
      );
      scale /= 2;
    }
  }

  setBloom(enabled: boolean, intensity: number): void {
    this.bloomEnabled = enabled;
    this.bloomScale = clamp(intensity, 0, 2);
    this.applyStrengths();
  }

  setEffectsIntensity(value: number): void {
    this.effectsScale = clamp(value, 0, 1);
    this.applyStrengths();
  }

  /**
   * Reduces effects in the order the readability rule demands. A budget of 1
   * is full strength; lower values cut chromatic aberration first, then bloom,
   * then the vignette. Obstacle visibility is never what gets cut.
   */
  setReadabilityBudget(budget: number): void {
    this.readabilityBudget = clamp(budget, 0, 1);
    this.applyStrengths();
  }

  /**
   * [PRD 16 / 17] Effects follow the run's visual intensity: minimal in INTRO,
   * aggressive in OVERLOAD. `intensity` is already scaled by the player's
   * Visual intensity setting.
   */
  setVisualIntensity(intensity: number): void {
    const next = clamp(intensity, 0, 1);
    // Bloom and vignette only need re-deriving when the value visibly moves.
    if (Math.abs(next - this.visualIntensity) > 1e-3) {
      this.visualIntensity = next;
      this.applyStrengths();
    }

    const from = VISUAL.CHROMATIC_ABERRATION_FROM_INTENSITY;
    const over = Math.max(0, next - from);
    const range = Math.max(1e-6, 1 - from);
    const aberration =
      (over / range) *
      VISUAL.CHROMATIC_ABERRATION_MAX *
      this.effectsScale *
      // Aberration is the first thing sacrificed, so it fades out fastest.
      Math.max(0, this.readabilityBudget * 2 - 1);
    this.composite.uniforms['uAberration']!.value = aberration;
    this.composite.uniforms['uSpeedBlur']!.value =
      this.quality === 'low'
        ? 0
        : VISUAL.SPEED_BLUR * next * this.effectsScale * this.motionScale * this.readabilityBudget;
  }

  /**
   * [PRD 11] Drives the collision feedback from the sequence's progress, 0 to
   * 1. The distortion peaks during the ~100 ms hit-stop and relaxes as the
   * frame fades; the fade itself is held at its final value behind the results
   * screen so the scene never snaps back to full brightness.
   *
   * The distortion honours the Effects intensity setting; the fade and flash
   * do not, so the collision always reads even with effects turned off.
   */
  setImpact(progress: number): void {
    const u = this.composite.uniforms;
    const p = clamp(progress, 0, 1);
    if (p <= 0) {
      u['uImpactAberration']!.value = 0;
      u['uImpactWarp']!.value = 0;
      u['uDesaturate']!.value = 0;
      u['uFlash']!.value = 0;
      u['uFade']!.value = 0;
      return;
    }

    const hold = IMPACT.FREEZE_SECONDS / IMPACT.TOTAL_SECONDS;
    // Full strength through the hit-stop, then an ease-out to nothing.
    const relax = p <= hold ? 1 : 1 - (p - hold) / (1 - hold);
    const distortion = relax * relax * this.effectsScale;

    u['uImpactAberration']!.value = VISUAL.IMPACT_ABERRATION * distortion;
    u['uImpactWarp']!.value = VISUAL.IMPACT_WARP * distortion;
    u['uWarpPhase']!.value = p * VISUAL.IMPACT_WARP_FREQUENCY * 0.5;
    u['uDesaturate']!.value = VISUAL.IMPACT_DESATURATE * Math.min(1, relax * 1.5);
    u['uFlash']!.value = p <= hold ? VISUAL.IMPACT_FLASH * (1 - p / hold) : 0;
    u['uFade']!.value =
      VISUAL.IMPACT_FADE_TO *
      smoothstep((p - VISUAL.IMPACT_FADE_FROM) / (1 - VISUAL.IMPACT_FADE_FROM));
  }

  /**
   * Overload colour pulse past 150 s. `overdrive` is already scaled by the
   * Visual intensity setting. `simTime` is simulation time, so the pulse
   * freezes whenever the simulation does: paused, crashed or in a menu.
   */
  setOverload(overdrive: number, simTime: number): void {
    // A new run restarts the clock; never step backwards.
    const dt = simTime >= this.overloadClock ? simTime - this.overloadClock : 0;
    this.overloadClock = simTime;
    const amount = clamp(overdrive, 0, 1);
    if (amount <= 0) {
      this.composite.uniforms['uPulse']!.value = 0;
      return;
    }
    const hz = lerp(VISUAL.OVERLOAD_PULSE_HZ_MIN, VISUAL.OVERLOAD_PULSE_HZ_MAX, amount);
    this.overloadPhase = (this.overloadPhase + Math.PI * 2 * hz * dt) % (Math.PI * 2);
    const wave = 0.5 + 0.5 * Math.sin(this.overloadPhase);
    this.composite.uniforms['uPulse']!.value = amount * wave * this.effectsScale;
  }

  private applyStrengths(): void {
    const intensityBloom = lerp(VISUAL.BLOOM_INTENSITY_FLOOR, 1, this.visualIntensity);
    const intensityVignette = lerp(VISUAL.VIGNETTE_INTENSITY_FLOOR, 1, this.visualIntensity);

    this.bloomActive = this.bloomEnabled && this.readabilityBudget > 0.15;
    this.composite.uniforms['uBloom']!.value =
      VISUAL.BLOOM_STRENGTH *
      QUALITY_BLOOM.strength[this.quality] *
      intensityBloom *
      this.bloomScale *
      this.effectsScale *
      Math.min(1, this.readabilityBudget * 1.4);
    this.composite.uniforms['uVignette']!.value =
      VISUAL.VIGNETTE_STRENGTH *
      intensityVignette *
      this.effectsScale *
      Math.min(1, this.readabilityBudget * 2);
    this.composite.uniforms['uSaturation']!.value = VISUAL.GRADE_SATURATION;
    this.composite.uniforms['uContrast']!.value = VISUAL.GRADE_CONTRAST;
  }

  private draw(material: ShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  private blur(material: ShaderMaterial, from: WebGLRenderTarget, to: WebGLRenderTarget): void {
    material.uniforms['tInput']!.value = from.texture;
    (material.uniforms['uTexel']!.value as Vector2).set(0.5 / from.width, 0.5 / from.height);
    this.draw(material, to);
  }

  render(): void {
    const renderer = this.renderer;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);

    const u = this.composite.uniforms;
    if (this.bloomActive) {
      const count = QUALITY_BLOOM.levels[this.quality];
      this.blur(this.prefilter, this.target, this.levels[0]!);
      for (let i = 1; i < count; i += 1) {
        this.blur(this.downsample, this.levels[i - 1]!, this.levels[i]!);
      }
      // The passes back up add to what is already there.
      renderer.autoClear = false;
      for (let i = count - 1; i > 0; i -= 1) {
        this.blur(this.upsample, this.levels[i]!, this.levels[i - 1]!);
      }
      renderer.autoClear = true;
    }
    u['tScene']!.value = this.target.texture;
    u['tBloom']!.value = this.levels[0]!.texture;
    const strength = u['uBloom']!.value as number;
    if (!this.bloomActive) u['uBloom']!.value = 0;
    this.draw(this.composite, null);
    u['uBloom']!.value = strength;
  }

  dispose(): void {
    this.target.dispose();
    for (const level of this.levels) level.dispose();
    for (const material of [this.prefilter, this.downsample, this.upsample, this.composite]) {
      material.dispose();
    }
    this.quad.geometry.dispose();
  }
}
