/**
 * TURBINE RUSH — the WebGL renderer.
 *
 * Owns the scene, the camera, the views and post-processing. It reads the
 * simulation and never writes to it, so nothing here can change how a run
 * plays — only how it looks.
 *
 * There is exactly one renderer and one WebGL context for the whole
 * application: the menu's background tunnel is this same scene running at
 * reduced intensity, not a second canvas.
 */

import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { CAMERA, RENDER, WORLD } from '../config/GameConfig';
import { streakById } from '../config/Looks';
import { TUNNEL } from '../config/TunnelConfig';
import { VISUAL } from '../config/VisualConfig';
import type { PowerKind } from '../config/PowerConfig';
import type { EnergyPickup, Game } from '../game/Game';
import { clamp } from '../utils/MathUtils';
import type { QualityLevel, Settings } from '../types';
import { CameraController } from './CameraController';
import { EnergyView } from './EnergyView';
import { disposeGeometries } from './Geometries';
import { GpuTimer } from './GpuTimer';
import { MATERIAL_COUNT, disposeMaterials } from './Materials';
import { PostProcessing } from './PostProcessing';
import { blendPalettes, paletteForTier, type ResolvedPalette } from './Palettes';
import {
  SHARED_UNIFORMS,
  applyPaletteUniforms,
  setTunnelBreath,
  wrapDistance,
} from './Shading';
import { SurfaceTextures } from './SurfaceTextures';
import { DustView, ObstacleView, TunnelView } from './WorldView';

const PIXEL_RATIO: Readonly<Record<QualityLevel, number>> = {
  low: RENDER.PIXEL_RATIO_LOW,
  medium: RENDER.PIXEL_RATIO_MEDIUM,
  high: RENDER.PIXEL_RATIO_HIGH,
  ultra: RENDER.PIXEL_RATIO_ULTRA,
};

/** Order in which quality is given up when frames get expensive. */
const DOWNGRADE_PATH: Readonly<Record<QualityLevel, QualityLevel | null>> = {
  ultra: 'high',
  high: 'medium',
  medium: 'low',
  low: null,
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

export class RendererError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RendererError';
  }
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly cameraController: CameraController;

  private readonly renderer: WebGLRenderer;
  private readonly surfaces: SurfaceTextures;
  private readonly tunnelView = new TunnelView();
  private readonly obstacleView = new ObstacleView();
  private readonly dustView = new DustView();
  private readonly post: PostProcessing;
  private readonly reducedMotion = prefersReducedMotion();
  private readonly energyView = new EnergyView(this.reducedMotion);

  private quality: QualityLevel = 'high';
  /** The player's Visual intensity setting, in [0, 1]. */
  private visualIntensityScale = 1;
  private theme = '';
  private paletteSeconds: number = VISUAL.PALETTE_LERP_SECONDS;
  private palette: ResolvedPalette;
  private paletteFrom: ResolvedPalette;
  private paletteTo: ResolvedPalette;
  private paletteBlend = 1;

  /**
   * Real time driving the tunnel's breath. It keeps running behind the menu
   * and the pause screen, so the tube always looks alive. Visual only.
   */
  private breathClock = 0;
  /** The breath is held still for players who ask the OS for reduced motion. */
  private readonly breathAmplitude = this.reducedMotion ? 0 : TUNNEL.BREATH_AMPLITUDE;

  private readonly gpuTimer: GpuTimer;
  /** Time spent submitting each frame, and what it cost the graphics card. */
  private costSamples: number[] = [];
  private paceSamples: number[] = [];
  private lastFrameAt = 0;
  private downgraded = false;
  /** Quality and pace before any automatic downgrade, to check that it helped. */
  private beforeDowngrade: { quality: QualityLevel; interval: number } | null = null;
  private contextLostHandler: ((event: Event) => void) | null = null;
  private contextRestoredHandler: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({
        canvas,
        // The scene is anti-aliased in its own render target instead.
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: false,
      });
    } catch (error) {
      throw new RendererError(
        error instanceof Error ? error.message : 'WebGL context could not be created',
      );
    }
    this.renderer = renderer;
    // A frame is several passes; count draw calls over all of them.
    this.renderer.info.autoReset = false;

    this.camera = new PerspectiveCamera(
      CAMERA.FOV_BASE,
      1,
      CAMERA.NEAR_CLIP,
      CAMERA.FAR_CLIP,
    );
    this.camera.position.set(0, 0, 0);
    this.cameraController = new CameraController(this.camera, this.reducedMotion);

    this.palette = paletteForTier('INTRO');
    this.paletteFrom = this.palette;
    this.paletteTo = this.palette;

    this.gpuTimer = new GpuTimer(this.renderer.getContext() as WebGL2RenderingContext);
    this.surfaces = new SurfaceTextures(this.renderer);
    this.scene.add(
      this.tunnelView.group,
      this.obstacleView.group,
      this.dustView.mesh,
      this.energyView.group,
    );
    this.applyPalette();

    this.post = new PostProcessing(this.renderer, this.scene, this.camera, this.reducedMotion);
    // Compiling now avoids a stall when the first obstacle comes into view.
    this.obstacleView.precompile(() => this.renderer.compile(this.scene, this.camera));
    this.attachContextHandlers();
  }

  /* -------------------------------------------------------------- *
   * Lifecycle
   * -------------------------------------------------------------- */

  private attachContextHandlers(): void {
    this.contextLostHandler = (event: Event): void => {
      // Prevent the default so the browser will attempt a restore.
      event.preventDefault();
      this.onContextLost?.();
    };
    this.contextRestoredHandler = (): void => {
      // Render targets come back empty, so the surface detail is drawn again.
      this.surfaces.bake();
      this.gpuTimer.reset();
      this.onContextRestored?.();
    };
    this.canvas.addEventListener('webglcontextlost', this.contextLostHandler);
    this.canvas.addEventListener('webglcontextrestored', this.contextRestoredHandler);
  }

  /** Set by the app so it can show the recovery screen. */
  onContextLost: (() => void) | null = null;
  onContextRestored: (() => void) | null = null;

  dispose(): void {
    if (this.contextLostHandler) {
      this.canvas.removeEventListener('webglcontextlost', this.contextLostHandler);
      this.contextLostHandler = null;
    }
    if (this.contextRestoredHandler) {
      this.canvas.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
      this.contextRestoredHandler = null;
    }
    this.post.dispose();
    this.tunnelView.dispose();
    this.obstacleView.dispose();
    this.dustView.dispose();
    this.energyView.dispose();
    this.surfaces.dispose();
    disposeMaterials();
    disposeGeometries();
    this.renderer.dispose();
  }

  /* -------------------------------------------------------------- *
   * Configuration
   * -------------------------------------------------------------- */

  applySettings(settings: Settings): void {
    this.beforeDowngrade = null;
    this.setQuality(settings.quality);
    this.cameraController.setBaseFov(settings.fov);
    this.cameraController.setShakeScale(settings.cameraShake);
    this.post.setBloom(settings.bloom, settings.bloomIntensity);
    this.post.setEffectsIntensity(settings.effectsIntensity);
    this.energyView.setStrength(settings.effectsIntensity);
    this.visualIntensityScale = clamp(settings.visualIntensity, 0, 1);
  }

  /** Puts on a tunnel theme and a streak style. The first call applies at once. */
  setLook(theme: string, streak: string): void {
    this.dustView.setStyle(streakById(streak));
    if (theme === this.theme) return;
    const first = this.theme === '';
    this.theme = theme;
    if (first) {
      this.palette = paletteForTier('INTRO', theme);
      this.paletteFrom = this.palette;
      this.paletteTo = this.palette;
      this.applyPalette();
    } else {
      this.paletteSeconds = VISUAL.THEME_LERP_SECONDS;
    }
  }

  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    this.post.setQuality(quality);
    this.applyPixelRatio();
  }

  private applyPixelRatio(): void {
    const device = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
    const ratio = Math.min(device, RENDER.PIXEL_RATIO_CAP, PIXEL_RATIO[this.quality]);
    this.renderer.setPixelRatio(ratio);
    this.post.setSize(this.canvas.clientWidth, this.canvas.clientHeight, ratio);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.cameraController.setAspect(w / h);
    this.renderer.setSize(w, h, false);
    this.applyPixelRatio();
    this.post.setSize(w, h, this.renderer.getPixelRatio());
  }

  /** Drops obstacle mesh assignments, for a restart or a return to the menu. */
  clearObstacles(): void {
    this.obstacleView.clear();
    this.energyView.clear();
  }

  /** Shows an energy cell being caught. `time` is the simulation's. */
  collectEnergy(pickup: Readonly<EnergyPickup>, time: number, speed = 0): void {
    this.energyView.collect(pickup, time, speed);
    this.cameraController.addKick(
      pickup.surge ? VISUAL.ENERGY_SURGE_FOV_KICK : VISUAL.ENERGY_FOV_KICK,
    );
  }

  /** The same for a power-up. */
  collectPower(kind: PowerKind, pickup: Readonly<EnergyPickup>, time: number): void {
    this.energyView.collect(pickup, time, 0, kind);
    this.cameraController.addKick(VISUAL.POWER_FOV_KICK);
  }

  /** The shield smashes an obstacle. */
  smash(broke: boolean, time: number): void {
    this.energyView.smash(broke, time);
    if (broke) this.cameraController.addKick(VISUAL.SMASH_FOV_KICK);
  }

  /* -------------------------------------------------------------- *
   * Frame
   * -------------------------------------------------------------- */

  /**
   * Draws one frame from the current simulation state. `dt` is real elapsed
   * time, used only for visual smoothing.
   */
  render(game: Game, dt: number, menuMode: boolean): void {
    const started = performance.now();

    this.updatePalette(game, dt);

    const distance = game.renderDistance;
    this.renderer.info.reset();
    this.tunnelView.sync(game.world.tunnel.segments);
    this.dustView.sync(distance, this.reducedMotion ? 0 : game.speed);
    // Wrapped well before float precision could matter; the breath is periodic in it.
    this.breathClock = (this.breathClock + Math.max(0, dt)) % (TUNNEL.BREATH_PERIOD * 1000);
    setTunnelBreath(this.breathClock, distance, this.breathAmplitude);
    SHARED_UNIFORMS.uDistance.value = wrapDistance(distance);
    SHARED_UNIFORMS.uTime.value = this.breathClock;
    if (menuMode) {
      this.obstacleView.clear();
      this.energyView.clear();
    } else {
      this.obstacleView.sync(game.world.active, distance, game.time);
    }

    // Settings and Credits opened from the start screen keep its framing; opened
    // from a paused run, the run's own view stays put.
    this.cameraController.update(game.player, game.speed, dt, game.phase === 'IDLE');
    SHARED_UNIFORMS.uCamera.value.copy(this.camera.position);
    // After the camera has moved, as a caught cell flies to a spot in front of it.
    if (!menuMode) {
      this.energyView.sync(game, distance, this.camera.position.x, this.camera.position.y);
    }
    // [PRD 16 / 17] Effects build with the run, scaled by the player's setting.
    // The menu background stays at the calm opening look.
    this.post.setVisualIntensity(
      menuMode ? 0 : game.state.visualIntensity * this.visualIntensityScale,
    );
    // Overdrive past 150 s pulses the frame, on simulation time so a paused or
    // crashed run holds still.
    this.post.setOverload(
      menuMode ? 0 : game.state.overdrive * this.visualIntensityScale,
      game.time,
    );
    // [PRD 11] Collision distortion and the fade into the results screen.
    this.post.setImpact(menuMode ? 0 : game.impactProgress);
    this.gpuTimer.begin();
    this.post.render();
    this.gpuTimer.end();

    this.trackFrameCost(started);
  }

  /** Cross-fades between phase palettes over the configured duration. */
  private updatePalette(game: Game, dt: number): void {
    const target = paletteForTier(game.state.tier, this.theme);
    if (target.id !== this.paletteTo.id) {
      this.paletteFrom = this.palette;
      this.paletteTo = target;
      this.paletteBlend = 0;
    }
    if (this.paletteBlend < 1) {
      this.paletteBlend = clamp(this.paletteBlend + dt / this.paletteSeconds, 0, 1);
      this.palette = blendPalettes(this.paletteFrom, this.paletteTo, this.paletteBlend);
      this.applyPalette();
      if (this.paletteBlend >= 1) this.paletteSeconds = VISUAL.PALETTE_LERP_SECONDS;
    }
  }

  private applyPalette(): void {
    applyPaletteUniforms(this.palette);
    // The far end of the tunnel opens onto the haze.
    this.renderer.setClearColor(SHARED_UNIFORMS.uHaze.value, 1);
  }

  /**
   * Watches the frame rate and gives up quality rather than frames. The time
   * spent in `render` says nothing about how long the graphics card took, so
   * that is timed too, or judged from the time between frames where the browser
   * has no timer for it.
   * [PRD 26 / Design 9] The downgrade is logged once so it is never silent.
   */
  private trackFrameCost(started: number): void {
    const cost = performance.now() - started;
    const interval = started - this.lastFrameAt;
    this.lastFrameAt = started;
    // A long gap is a hidden tab or a stopped loop, not a slow frame.
    if (this.downgraded || interval > 250) return;
    this.costSamples.push(cost);
    const sample = this.gpuTimer.supported ? this.gpuTimer.poll() : interval;
    if (sample !== null) this.paceSamples.push(sample);
    if (this.costSamples.length < RENDER.FRAME_TIME_SAMPLES) return;

    const pace = Math.max(median(this.paceSamples), median(this.costSamples));
    this.costSamples = [];
    this.paceSamples = [];
    if (pace <= RENDER.FRAME_TIME_BUDGET_MS) return;

    this.beforeDowngrade ??= { quality: this.quality, interval: pace };
    const next = DOWNGRADE_PATH[this.quality];
    if (next !== null) {
      console.warn(
        `TURBINE RUSH: ${pace.toFixed(1)} ms per frame exceeds the ${RENDER.FRAME_TIME_BUDGET_MS} ms budget; quality reduced from ${this.quality} to ${next}.`,
      );
      this.setQuality(next);
      return;
    }

    this.downgraded = true;
    const before = this.beforeDowngrade;
    if (before.quality !== 'low' && pace > before.interval * 0.9) {
      // Even the lowest quality runs no faster, so the graphics are not what
      // holds the frame rate down: a capped display or a power-saving mode is.
      console.warn(
        `TURBINE RUSH: lowering quality did not change the frame rate; restored ${before.quality}.`,
      );
      this.setQuality(before.quality);
      return;
    }
    // Nothing left to give up: cut effects instead, readability order first.
    this.post.setReadabilityBudget(0.4);
    console.warn(
      `TURBINE RUSH: ${pace.toFixed(1)} ms per frame exceeds the ${RENDER.FRAME_TIME_BUDGET_MS} ms budget at the lowest quality; reducing post-processing.`,
    );
  }

  /* -------------------------------------------------------------- *
   * Diagnostics
   * -------------------------------------------------------------- */

  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  get instancedDrawCalls(): number {
    return this.tunnelView.drawCalls + this.obstacleView.drawCalls + this.energyView.drawCalls;
  }

  get materialCount(): number {
    return MATERIAL_COUNT;
  }

  get activeQuality(): QualityLevel {
    return this.quality;
  }

  get currentPalette(): ResolvedPalette {
    return this.palette;
  }

  /** Exposed for diagnostics and for the browser QA pass. */
  get info(): { calls: number; triangles: number; segments: number } {
    return {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      segments: WORLD.SEGMENT_COUNT,
    };
  }
}
