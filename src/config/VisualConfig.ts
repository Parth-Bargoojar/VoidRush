/**
 * VOIDRUSH — visual configuration.
 *
 * Palette hexes are taken verbatim from CONTEXT.md section 8 / Design.md
 * section 3. CONTEXT.md is the highest-precedence document, so where PRD 23 and
 * Design 3 disagree about palette ordering and about Palette B's dark tone,
 * CONTEXT.md's version is used.
 */

import type { DifficultyTier } from '../types';
import { frozen } from './frozen';

/** One gameplay palette, in the roles the renderer consumes. */
export interface PaletteSpec {
  readonly id: string;
  readonly name: string;
  /** Deep tone used as the tunnel base and the scene background/fog. */
  readonly depth: number;
  /** Saturated environment tone used for tunnel accent blocks. */
  readonly environment: number;
  /** Primary obstacle colour. */
  readonly obstaclePrimary: number;
  /** Secondary obstacle geometry. */
  readonly obstacleSecondary: number;
  /** Emissive highlight / gap boundary. */
  readonly emissive: number;
  /** Paint on the tunnel's hull: a muted steel, so the lights carry the hue. */
  readonly wall: number;
  /** Light given off by the tunnel's rings. Pale, so obstacles keep their colour. */
  readonly light: number;
  /** Colour distance fades into. */
  readonly haze: number;
}

/** [CONTEXT 8] Palette A — Blue/Yellow. The default palette. */
const PALETTE_A: PaletteSpec = Object.freeze({
  id: 'A',
  name: 'BLUE / YELLOW',
  depth: 0x0b2a4a,
  environment: 0x1769aa,
  obstaclePrimary: 0xf2c230,
  obstacleSecondary: 0xc87816,
  emissive: 0xffe66d,
  wall: 0x7d93ad,
  light: 0xc4e2ff,
  haze: 0x0b2038,
});

/** [CONTEXT 8] Palette B — Cyan/Red. */
const PALETTE_B: PaletteSpec = Object.freeze({
  id: 'B',
  name: 'CYAN / RED',
  depth: 0x064b59,
  environment: 0x13cfe3,
  obstaclePrimary: 0xff5260,
  obstacleSecondary: 0xe63946,
  emissive: 0xe8e8e8,
  wall: 0x6b9199,
  light: 0xdcf8ff,
  haze: 0x062b33,
});

/**
 * [CONTEXT 8] Palette C — Purple/Magenta. Magenta is the obstacle tone, Blue is
 * secondary geometry and Bright Magenta is the emissive highlight, exactly as
 * the document assigns them.
 */
const PALETTE_C: PaletteSpec = Object.freeze({
  id: 'C',
  name: 'PURPLE / MAGENTA',
  depth: 0x24103f,
  environment: 0x7136d9,
  obstaclePrimary: 0xd629c9,
  obstacleSecondary: 0x3155e7,
  emissive: 0xff58e7,
  wall: 0x7d72a3,
  light: 0xdccaff,
  haze: 0x190b33,
});

/**
 * [CONTEXT 8] Palette D — Red Overload. Reserved for high-intensity gameplay.
 * The document lists only four tones here, so Crimson doubles as the secondary
 * geometry colour and Pink serves as the highlight.
 */
const PALETTE_D: PaletteSpec = Object.freeze({
  id: 'D',
  name: 'RED OVERLOAD',
  depth: 0x09090b,
  environment: 0xc9182b,
  obstaclePrimary: 0xf02d3a,
  obstacleSecondary: 0xc9182b,
  emissive: 0xff6b7a,
  wall: 0x6e6266,
  light: 0xffc2b0,
  haze: 0x24060a,
});

export const PALETTES: ReadonlyArray<PaletteSpec> = Object.freeze([
  PALETTE_A,
  PALETTE_B,
  PALETTE_C,
  PALETTE_D,
]);

/** Which palette each difficulty phase uses. Transitions lerp over 3 seconds. */
export const TIER_PALETTE: Readonly<Record<DifficultyTier, number>> = Object.freeze({
  INTRO: 0,
  BUILD: 1,
  INTENSE: 2,
  OVERLOAD: 3,
});

export const VISUAL = frozen({
  /** Seconds a palette cross-fade takes. */
  PALETTE_LERP_SECONDS: 3,
  /** The same when the player puts on another tunnel theme. */
  THEME_LERP_SECONDS: 0.5,
  /**
   * Minimum luminance contrast between obstacle geometry and the tunnel base.
   * Checked numerically by tests, not by eye. The tunnel base is darkened
   * automatically until this holds.
   */
  MIN_OBSTACLE_CONTRAST: 4.5,
  /** Headroom applied when darkening, so the assertion is not borderline. */
  TARGET_OBSTACLE_CONTRAST: 5,
  /** Multiplier applied to the depth tone to get the tunnel base. */
  TUNNEL_BASE_DARKEN: 0.9,
  /** The page background behind the canvas sits well below the tunnel. */
  BACKGROUND_DARKEN: 0.3,

  /*
   * Lighting. Surfaces are lit in linear light with no upper limit, then the
   * whole frame is exposed and tone mapped once, like a camera would.
   */
  EXPOSURE: 1.15,
  /** Brightness of the light sources themselves; above 1 they bloom. */
  RING_GLOW: 5,
  STRIP_GLOW: 3.4,
  EDGE_GLOW: 4,
  STREAK_GLOW: 0.5,
  /** Light an obstacle gives off in its own colour, so none is ever lost in shadow. */
  OBSTACLE_SELF_LIGHT: 0.16,
  /** Distance scale of the haze, in world units. */
  HAZE_DISTANCE: 230,

  BONUS_COLOR: 0x5dffb0,
  /** Energy cells share the bonus green: whatever the theme, green is worth going for. */
  ENERGY_COLOR: 0x08e868,
  ENERGY_GLOW: 1.15,
  ENERGY_CORE_GLOW: 1.5,
  /*
   * Catching a cell: it is pulled in to a point low in front of the player,
   * bursts there, and sends a wave of light down the tunnel. All of it is over
   * well before the next obstacle, and stays out of the middle of the view.
   */
  ENERGY_PULL_SECONDS: 0.12,
  ENERGY_BURST_SECONDS: 0.42,
  /** Where the burst happens, in front of the camera. */
  ENERGY_BURST_Y: -1.15,
  ENERGY_BURST_Z: -3.2,
  ENERGY_SPARKS: 14,
  ENERGY_SURGE_SPARKS: 30,
  /** The wave down the tunnel wall: how long it takes, how far it runs. */
  ENERGY_WAVE_SECONDS: 0.75,
  ENERGY_WAVE_LENGTH: 230,
  ENERGY_WAVE_GLOW: 0.6,
  ENERGY_SURGE_WAVE_GLOW: 1.9,
  /** A cell the magnet brings in has further to come. */
  MAGNET_PULL_SECONDS: 0.22,

  /** Power-ups. ui.css has lighter versions of the same colours. */
  POWER_COLORS: Object.freeze({ SHIELD: 0x1c8dff, MAGNET: 0xff2a50, SLOW: 0x8f4dff }),
  POWER_WAVE_GLOW: 1.3,
  POWER_FOV_KICK: 4,
  /** A shield breaking: pieces of the obstacle, and a wave to match. */
  SMASH_SECONDS: 0.55,
  SMASH_CHUNKS: 60,
  SMASH_WAVE_GLOW: 2.2,
  SMASH_FOV_KICK: 8,
  /** Momentary widening of the view, in degrees. */
  ENERGY_FOV_KICK: 2.2,
  ENERGY_SURGE_FOV_KICK: 6,

  BLOOM_STRENGTH: 0.55,
  /** Linear brightness above which light spills into the bloom. */
  BLOOM_THRESHOLD: 1.1,
  /** Radial blur at the edge of the frame at full visual intensity. */
  SPEED_BLUR: 0.05,

  VIGNETTE_STRENGTH: 0.32,
  GRADE_SATURATION: 1.1,
  GRADE_CONTRAST: 1.04,

  /**
   * [PRD 26] Chromatic aberration is optional and edge-only. It begins once
   * the effective visual intensity (difficulty × the Visual intensity setting)
   * passes this point.
   */
  CHROMATIC_ABERRATION_FROM_INTENSITY: 0.6,
  CHROMATIC_ABERRATION_MAX: 0.0022,

  /**
   * [PRD 17 / 16] Effects scale with difficulty: INTRO asks for "minimal visual
   * effects" and INTENSE / OVERLOAD for "more aggressive" ones. Bloom and
   * vignette run from these floors at zero intensity up to full strength at
   * maximum intensity, so the look builds with the run instead of starting at
   * its peak.
   */
  BLOOM_INTENSITY_FLOOR: 0.55,
  VIGNETTE_INTENSITY_FLOOR: 0.6,

  /*
   * [PRD 11] Collision feedback: after the ~100 ms hit-stop the frame warps,
   * splits its colour channels and drains of colour, then fades toward black
   * as the results screen takes over. Values are shader-space amounts.
   */
  /** Whole-screen channel split at the moment of impact. */
  IMPACT_ABERRATION: 0.018,
  /** Amplitude of the radial ripple, in UV units. */
  IMPACT_WARP: 0.01,
  /** Ripple rings across the screen radius. */
  IMPACT_WARP_FREQUENCY: 38,
  /** How far the frame desaturates at peak distortion (0 keeps full colour). */
  IMPACT_DESATURATE: 0.7,
  /** Additive white flash during the hit-stop. */
  IMPACT_FLASH: 0.35,
  /** Fraction of the feedback sequence after which the fade begins. */
  IMPACT_FADE_FROM: 0.45,
  /** Final darkening held behind the results screen (1 would be black). */
  IMPACT_FADE_TO: 0.7,

  /*
   * Overload colour pulse, driven by difficulty overdrive (past 150 s). A
   * rhythmic swell in brightness and saturation across the whole frame. Kept
   * well under 3 Hz, the WCAG general-flash threshold, and scaled by both the
   * Effects intensity and Visual intensity settings.
   */
  OVERLOAD_PULSE_BRIGHTNESS: 0.14,
  OVERLOAD_PULSE_SATURATION: 0.35,
  OVERLOAD_PULSE_HZ_MIN: 0.8,
  OVERLOAD_PULSE_HZ_MAX: 2,

  /** Menu background runs the tunnel at reduced intensity. [Design 10] 20-30%. */
  MENU_SPEED_FACTOR: 0.25,

  /** HUD de-emphasis at high difficulty. */
  HUD_MIN_OPACITY: 0.55,
});

/**
 * [TRD Quality Scaling] Low reduces bloom and effects; Ultra is the maximum
 * supported quality. Gameplay is identical at every level: these values only
 * reach the post-processing chain.
 */
export const QUALITY_BLOOM = Object.freeze({
  /** Bloom strength multiplier per quality level. */
  strength: Object.freeze({ low: 0.7, medium: 1, high: 1, ultra: 1.1 }),
  /** Size of the first bloom level, as a fraction of the canvas. */
  resolution: Object.freeze({ low: 0.25, medium: 0.5, high: 0.5, ultra: 0.5 }),
  /** Number of blur levels. Each is half the size of the one before. */
  levels: Object.freeze({ low: 4, medium: 5, high: 6, ultra: 6 }),
});

/** Multisample anti-aliasing per quality level. */
export const QUALITY_SAMPLES = Object.freeze({ low: 0, medium: 2, high: 4, ultra: 4 });
