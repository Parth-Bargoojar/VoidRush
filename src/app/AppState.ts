/**
 * TURBINE RUSH — the application controller.
 *
 * Owns the engine, the renderer, the audio graph, input and persistence, and
 * exposes a small command surface to React. React calls methods here; it never
 * reaches into the simulation.
 *
 * [§13] Every optional subsystem fails soft. A missing WebGL context surfaces a
 * recovery screen, audio failure leaves a silent no-op backend, unavailable
 * storage falls back to memory, and an uncaught error during play ends the run
 * with a diagnostic rather than freezing the canvas.
 */

import { AudioEngine } from '../audio/AudioEngine';
import type { SoundId } from '../config/AudioConfig';
import { ENERGY } from '../config/EnergyConfig';
import { CAMERA, MOVEMENT, REVIVE } from '../config/GameConfig';
import { GAMEPAD } from '../config/GamepadConfig';
import { VISUAL } from '../config/VisualConfig';
import type { LookKind } from '../config/Looks';
import type { PowerKind } from '../config/PowerConfig';
import { NEAR_MISS_REWARD } from '../config/ScoreConfig';
import { Game, type EnergyPickup } from '../game/Game';
import { GameLoop } from '../game/GameLoop';
import { GameStateMachine, type GameAction } from '../game/GameStateMachine';
import { ALL_OBSTACLE_TYPES } from '../obstacles/ObstacleFactory';
import { InputManager } from '../game/InputManager';
import { detectTouchPrimary, resolveControlMode, tiltUsable } from '../input/ControlMode';
import { GyroscopeInput } from '../input/GyroscopeInput';
import { GamepadInput, type GamepadAction } from '../input/GamepadInput';
import type { CalibrationResult } from '../input/tilt';
import { buildRunStats, mergeStats } from '../game/RunStats';
import { Renderer, RendererError } from '../rendering/Renderer';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../persistence/SettingsStorage';
import { loadProgress, saveProgress } from '../persistence/ProgressStorage';
import { loadStats, saveStats } from '../persistence/ScoreStorage';
import { dailySeed, dayKey } from '../progress/Daily';
import {
  bankRun,
  buyLook,
  equipLook,
  dealMissions,
  missionViews,
  type MissionView,
  type Progress,
  type RunReport,
} from '../progress/Progress';
import { seedFromString } from '../utils/Random';
import { now } from '../utils/Timing';
import type {
  ActiveControl,
  ControlInfo,
  GameState,
  NearMissTier,
  ObstacleType,
  PersistedStats,
  RunStats,
  Settings,
} from '../types';
import { GameBridge } from './GameBridge';

/** Vibration lengths in ms. Kept short: feedback, not a buzz. */
const HAPTIC_NEAR_MISS_MS = 12;
const HAPTIC_ENERGY_MS = 18;
/** What each power-up does, in as few words as fit on the way past. */
const POWER_LABEL: Readonly<Record<PowerKind, string>> = Object.freeze({
  SHIELD: 'SHIELD: +1 LIFE',
  MAGNET: 'MAGNET: ENERGY ×2',
  SLOW: 'SLOW MOTION',
});
const HAPTIC_POWER: readonly number[] = [30, 30, 30];
const HAPTIC_SURGE: readonly number[] = [20, 30, 45];
const HAPTIC_COLLISION: readonly number[] = [45, 40, 90];

export interface AppListener {
  onStateChange: (state: GameState) => void;
  onSettingsChange: (settings: Settings) => void;
  onStatsChange: (stats: PersistedStats) => void;
  onRunEnd: (stats: RunStats, report: RunReport) => void;
  /** Energy, unlocks, missions or the daily record changed. */
  onProgressChange: (progress: Progress) => void;
  onFatal: (message: string) => void;
  /** Control mode, tilt status or calibration changed. Low frequency. */
  onControlChange: (info: ControlInfo) => void;
  /**
   * A controller button or direction was pressed outside a run. The screens
   * own focus, so menu navigation is handled in the UI layer.
   */
  onGamepadAction?: (action: GamepadAction) => void;
  /** A controller was connected or disconnected. Low frequency. */
  onGamepadChange?: (info: GamepadInfo) => void;
}

export interface GamepadInfo {
  /** At least one controller is connected. */
  connected: boolean;
  /** At least one connected controller can rumble. */
  rumble: boolean;
}

/**
 * Development only: reads `?archetype=` so every obstacle in a run is one
 * archetype, for inspecting it in the real game. Ignored in production builds
 * and for unknown names.
 */
function archetypeFromLocation(): ObstacleType | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('archetype');
  if (raw === null) return null;
  const name = raw.toUpperCase();
  return ALL_OBSTACLE_TYPES.find((type) => type === name) ?? null;
}

/** Reads `?seed=` so a run can be reproduced exactly. */
function seedFromLocation(): number | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('seed');
  if (raw === null) return null;
  const numeric = Number(raw);
  return Number.isFinite(numeric) && numeric !== 0 ? numeric >>> 0 : seedFromString(raw);
}

export class VoidrushApp {
  readonly bridge = new GameBridge();
  readonly game: Game;
  readonly audio = new AudioEngine();
  /** Tilt steering. Created on load but never asks for permission on its own. */
  readonly tilt = new GyroscopeInput();
  /** Physical controllers. Polled once per frame by the loop; owns no listeners. */
  readonly gamepad = new GamepadInput();

  private renderer: Renderer | null = null;
  private readonly machine: GameStateMachine;
  private readonly loop: GameLoop;
  private input: InputManager | null = null;
  private listener: AppListener | null = null;

  private settings: Settings;
  private stats: PersistedStats;
  /** Lifetime stats before this run, so a revived run is never counted twice. */
  private statsBeforeRun: PersistedStats;
  private lastRun: RunStats | null = null;
  private progress: Progress;
  /** Progress before this run, for the same reason. */
  private progressBeforeRun: Progress;
  /** The day whose challenge is being flown; null in a normal run. */
  private dailyDay: string | null = null;
  /** The current flight has not been banked yet. */
  private unbanked = false;
  /** Missions already announced as complete during this run. */
  private readonly announced = new Set<string>();
  private resizeObserver: ResizeObserver | null = null;
  private windowResizeHandler: (() => void) | null = null;
  private orientationHandler: (() => void) | null = null;
  private orientationTimer: ReturnType<typeof setTimeout> | null = null;
  private firstTouchHandler: (() => void) | null = null;
  private readonly touchPrimary = detectTouchPrimary();
  private control: ControlInfo;
  private gamepadInfo: GamepadInfo = { connected: false, rumble: false };
  private seedOverride: number | null;
  private playBlocked = false;
  private runSeed = 1;
  private disposed = false;
  /** Cost of the last audio-graph construction, surfaced to the QA pass. */
  private lastUnlockMs = 0;

  constructor() {
    this.settings = loadSettings();
    this.stats = loadStats();
    this.statsBeforeRun = this.stats;
    const progress = loadProgress();
    this.progress = dealMissions(progress, this.today);
    if (this.progress !== progress) saveProgress(this.progress);
    this.progressBeforeRun = this.progress;
    this.seedOverride = seedFromLocation();
    // Illegal transitions throw in development and are ignored in production.
    this.machine = new GameStateMachine('MENU', import.meta.env.DEV);

    this.game = new Game({
      seed: this.seedOverride ?? 1,
      sensitivity: this.settings.movementSensitivity,
    });
    this.game.setHooks({
      onSound: (id) => {
        this.audio.play(id);
        this.haptic(id);
      },
      onShake: (amount) => this.renderer?.cameraController.addShake(amount),
      onNearMiss: (tier, points) => this.onNearMiss(tier, points),
      onBonus: (label, points) => this.bridge.emit('BONUS', label, points, this.game.time),
      onComboMilestone: (multiplier) =>
        this.bridge.emit('COMBO', `COMBO ×${multiplier}`, multiplier, this.game.time),
      onSurvivalMilestone: (multiplier, label) =>
        this.bridge.emit('MILESTONE', label, multiplier, this.game.time),
      onEnergy: (pickup) => this.onEnergy(pickup),
      onPower: (kind, pickup) => this.onPower(kind, pickup),
      onPowerEnd: (kind) => this.audio.play(kind === 'SLOW' ? 'SLOW_END' : 'POWER_END'),
      onSmash: (broke) => this.onSmash(broke),
      onRunEnded: () => this.finishRun(),
    });

    const archetype = archetypeFromLocation();
    if (archetype) this.game.world.generator.setTypeOverride(archetype);

    this.loop = new GameLoop({
      step: (dt) => this.safeStep(dt),
      render: (dt) => this.safeRender(dt),
      publish: () => this.publish(),
      // A run steps only while PLAYING. The idle engine behind the menu, its
      // settings and its credits also steps, because an IDLE step does nothing
      // but advance the slow background drift [PRD 30, Screen 1].
      shouldStep: () => this.machine.state === 'PLAYING' || this.game.phase === 'IDLE',
      poll: () => this.pollGamepad(),
    });

    this.control = {
      active: 'keyboard',
      status: this.tilt.status,
      calibrated: false,
      touchPrimary: this.touchPrimary,
    };
    this.applyTiltTuning();
  }

  /* -------------------------------------------------------------- *
   * Mounting
   * -------------------------------------------------------------- */

  /** Attaches to the canvas. Returns false when WebGL is unavailable. */
  mount(canvas: HTMLCanvasElement, listener: AppListener): boolean {
    this.listener = listener;

    try {
      this.renderer = new Renderer(canvas);
    } catch (error) {
      const message =
        error instanceof RendererError ? error.message : 'WebGL could not be initialised';
      listener.onFatal(message);
      return false;
    }

    this.renderer.onContextLost = (): void => {
      this.loop.stop();
      listener.onFatal('The graphics context was lost.');
    };
    this.renderer.onContextRestored = (): void => {
      this.loop.start();
    };

    this.renderer.applySettings(this.settings);
    this.renderer.setLook(this.progress.theme, this.progress.streak);
    this.applyViewportSize();

    this.windowResizeHandler = (): void => this.applyViewportSize();
    window.addEventListener('resize', this.windowResizeHandler);
    window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    // Mobile toolbars sliding in and out change the visible height; not every
    // browser reports that as a window resize.
    window.visualViewport?.addEventListener('resize', this.windowResizeHandler);
    // iOS reports the old size for a moment after rotating, so measure again
    // once the rotation has settled.
    this.orientationHandler = (): void => {
      if (this.orientationTimer !== null) clearTimeout(this.orientationTimer);
      this.orientationTimer = setTimeout(() => {
        this.orientationTimer = null;
        this.applyViewportSize();
      }, 300);
    };
    window.addEventListener('orientationchange', this.orientationHandler);
    // Mobile Safari only lets audio start inside a touch handler itself, so the
    // first touch anywhere unlocks it synchronously.
    this.firstTouchHandler = (): void => {
      this.detachFirstTouch();
      if (!this.disposed) this.gesture();
    };
    window.addEventListener('touchend', this.firstTouchHandler, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.applyViewportSize());
      this.resizeObserver.observe(canvas);
    }

    this.input = new InputManager({
      onPauseToggle: () => this.handleEscape(),
      onPauseKey: () => this.togglePause(),
      // [§9.4] Losing focus or visibility forces a pause.
      onBlur: () => this.pause(),
      isPlaying: () => this.machine.state === 'PLAYING',
    });
    this.input.attach();
    this.input.setTiltSource(this.tilt);

    this.tilt.setCallbacks({
      onStatusChange: (status) => {
        // A dead sensor mid-run would leave the ship unsteerable: stop the run
        // rather than let the player crash through no fault of their own.
        if (status === 'lost' && this.machine.state === 'PLAYING' && this.input?.isTiltEnabled) {
          this.pause();
        }
        this.syncControl();
      },
      onCalibrationChange: () => this.syncControl(),
      // The mapping has already switched to the new orientation and the neutral
      // pose is gone. Pause; resuming runs calibration first (see App).
      onOrientationChange: () => {
        if (this.control.active === 'tilt') this.pause();
      },
    });
    // Android and other permission-free platforms start listening now, which
    // also finds out early whether a sensor is really there. iOS waits for a
    // tap: `start` refuses while permission is outstanding.
    this.syncControl();

    this.attachDiagnosticsHook();
    listener.onSettingsChange(this.settings);
    listener.onStatsChange(this.stats);
    listener.onProgressChange(this.progress);
    listener.onControlChange(this.control);
    this.loop.start();
    return true;
  }

  /**
   * Exposes a read-only diagnostics function, but only when the page is opened
   * with `?qa=1`. The automated browser pass uses it; a normal session never
   * gets a debug surface attached.
   */
  private attachDiagnosticsHook(): void {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('qa') !== '1') return;
    (window as unknown as { voidrushDiagnostics?: () => Record<string, number | string> })
      .voidrushDiagnostics = () => this.diagnostics();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop();
    this.tilt.dispose();
    this.input?.dispose();
    this.input = null;
    if (this.windowResizeHandler) {
      window.removeEventListener('resize', this.windowResizeHandler);
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.visualViewport?.removeEventListener('resize', this.windowResizeHandler);
      this.windowResizeHandler = null;
    }
    if (this.orientationHandler) {
      window.removeEventListener('orientationchange', this.orientationHandler);
      this.orientationHandler = null;
    }
    if (this.orientationTimer !== null) {
      clearTimeout(this.orientationTimer);
      this.orientationTimer = null;
    }
    this.detachFirstTouch();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.audio.dispose();
    this.renderer?.dispose();
    this.renderer = null;
    this.listener = null;
  }

  private detachFirstTouch(): void {
    if (!this.firstTouchHandler) return;
    window.removeEventListener('touchend', this.firstTouchHandler);
    this.firstTouchHandler = null;
  }

  private applyViewportSize(): void {
    if (!this.renderer) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.canvas.style.width = `${width}px`;
    this.renderer.canvas.style.height = `${height}px`;
    this.renderer.resize(width, height);
  }

  /* -------------------------------------------------------------- *
   * Frame
   * -------------------------------------------------------------- */

  /**
   * Reads the controllers once per frame. In a run the stick and D-pad steer
   * and Start pauses; everywhere else every press goes to the screens, which
   * move focus and press buttons exactly as a mouse or keyboard would. A
   * controller fault must never take the game down, so it fails soft.
   */
  private pollGamepad(): void {
    if (!this.input) return;
    try {
      const frame = this.gamepad.poll(now());
      const playing = this.machine.state === 'PLAYING';
      this.input.setGamepadAxis(playing ? frame.x : 0, playing ? frame.y : 0);

      if (
        frame.connected > 0 !== this.gamepadInfo.connected ||
        frame.rumble !== this.gamepadInfo.rumble
      ) {
        this.gamepadInfo = { connected: frame.connected > 0, rumble: frame.rumble };
        this.listener?.onGamepadChange?.(this.gamepadInfo);
      }

      for (const action of frame.actions) {
        if (this.machine.state === 'PLAYING') {
          if (action === 'start') this.pause();
        } else {
          this.listener?.onGamepadAction?.(action);
        }
      }
    } catch (error) {
      console.error('TURBINE RUSH: controller input failed:', error);
      this.input.setGamepadAxis(0, 0);
    }
  }

  private safeStep(dt: number): void {
    try {
      // Sensor events only recorded state; smoothing advances here, with the step.
      this.input?.update(dt);
      this.game.step(dt, this.input?.input);
    } catch (error) {
      this.handleFatalDuringPlay(error);
    }
  }

  private safeRender(dt: number): void {
    if (!this.renderer) return;
    try {
      this.renderer.render(this.game, dt, this.machine.state === 'MENU');
      this.audio.setSpeed(this.game.speed, this.game.state.overdrive);
    } catch (error) {
      this.handleFatalDuringPlay(error);
    }
  }

  /**
   * [§13] An uncaught error during play ends the run with a diagnostic. The
   * canvas is never left frozen with no way out.
   */
  private handleFatalDuringPlay(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.error('TURBINE RUSH: run aborted after an unexpected error:', error);
    if (this.machine.state === 'PLAYING') {
      this.game.abortRun();
      this.transition('DIE');
    } else {
      this.loop.stop();
      this.listener?.onFatal(message);
    }
  }

  private publish(): void {
    this.bridge.publish(
      {
        score: this.game.score.score,
        // The streak, not the score multiplier: +1 for every obstacle cleared.
        combo: this.game.score.consecutiveClears,
        speed: this.game.speed,
        timeSeconds: this.game.time,
        tier: this.game.state.tier,
        visualIntensity: this.game.state.visualIntensity,
        survivalMultiplier: this.game.score.survivalMultiplier,
        energy: this.game.score.energy,
        energyCharge: this.game.energyCharge,
        shield: this.game.powers.shield,
        magnet: this.game.powers.magnet,
        slow: this.game.powers.slow,
      },
      this.game.time,
    );
    if (this.machine.state === 'PLAYING') this.announceMissions();
  }

  /** Tells the player the moment a mission is done, rather than at the end. */
  private announceMissions(): void {
    for (const mission of this.missionsNow()) {
      if (!mission.done || this.announced.has(mission.kind)) continue;
      this.announced.add(mission.kind);
      this.bridge.emit('MISSION', 'MISSION COMPLETE', mission.reward, this.game.time);
      this.audio.play('REWARD');
    }
  }

  private onEnergy(pickup: Readonly<EnergyPickup>): void {
    this.renderer?.collectEnergy(pickup, this.game.time, this.game.difficulty.speedAt(this.game.time));
    this.audio.playEnergy(pickup.charge, pickup.core, pickup.surge, this.landsIn(pickup));
    if (pickup.surge) this.bridge.emit('SURGE', 'SURGE', ENERGY.SURGE_VALUE, this.game.time);
    if (pickup.surge) this.vibrate(HAPTIC_SURGE, GAMEPAD.RUMBLE_SURGE);
    else this.vibrate(HAPTIC_ENERGY_MS, GAMEPAD.RUMBLE_ENERGY);
  }

  private onPower(kind: PowerKind, pickup: Readonly<EnergyPickup>): void {
    this.renderer?.collectPower(kind, pickup, this.game.time);
    this.audio.playPower(kind, this.landsIn(pickup));
    this.bridge.emit('POWER', POWER_LABEL[kind], 0, this.game.time);
    this.vibrate(HAPTIC_POWER, GAMEPAD.RUMBLE_POWER);
  }

  /** The shield took a crash, or smashed what stood in the way just after. */
  private onSmash(broke: boolean): void {
    this.renderer?.smash(broke, this.game.time);
    this.audio.playSmash(broke);
    if (broke) this.bridge.emit('POWER', 'SHIELD SAVED YOU', 0, this.game.time);
    this.vibrate(HAPTIC_COLLISION, GAMEPAD.RUMBLE_COLLISION);
  }

  /** Seconds until a caught cell bursts, which runs on the world's clock. */
  private landsIn(pickup: Readonly<EnergyPickup>): number {
    const pull = pickup.pulled ? VISUAL.MAGNET_PULL_SECONDS : VISUAL.ENERGY_PULL_SECONDS;
    return pull / this.game.powers.rate;
  }

  /** Short vibrations for the events a player feels rather than watches. */
  private haptic(id: SoundId): void {
    if (id === 'COLLISION') this.vibrate(HAPTIC_COLLISION, GAMEPAD.RUMBLE_COLLISION);
    else if (id === 'NEAR_MISS') this.vibrate(HAPTIC_NEAR_MISS_MS, GAMEPAD.RUMBLE_NEAR_MISS);
  }

  private vibrate(
    pattern: number | readonly number[],
    rumble: Parameters<GamepadInput['rumble']>[0],
  ): void {
    if (!this.settings.haptics) return;
    // Controller rumble, on pads that support it.
    if (this.gamepadInfo.rumble) this.gamepad.rumble(rumble);
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(pattern as number | number[]);
    } catch {
      // Vibration is decoration; a refusal changes nothing.
    }
  }

  private onNearMiss(tier: NearMissTier, points: number): void {
    if (tier === 'NONE') return;
    this.bridge.emit('NEAR_MISS', 'NEAR MISS', points || NEAR_MISS_REWARD[tier], this.game.time);
  }

  /* -------------------------------------------------------------- *
   * Commands
   * -------------------------------------------------------------- */

  get state(): GameState {
    return this.machine.state;
  }

  get currentSettings(): Settings {
    return this.settings;
  }

  get controlInfo(): ControlInfo {
    return this.control;
  }

  get currentStats(): PersistedStats {
    return this.stats;
  }

  get currentProgress(): Progress {
    return this.progress;
  }

  /** Today, for the missions and the daily challenge. */
  get today(): string {
    return dayKey(new Date());
  }

  /** The missions with the run in flight counted in. */
  missionsNow(): MissionView[] {
    return missionViews(this.progressBeforeRun, this.unbanked ? this.runStats() : null);
  }

  get results(): RunStats | null {
    return this.lastRun;
  }

  private transition(action: GameAction): void {
    const before = this.machine.state;
    const after = this.machine.dispatch(action);
    if (after !== before) {
      // A stick or D-pad held into a new screen must be let go before it acts.
      this.gamepad.suppressHeld();
      this.listener?.onStateChange(after);
    }
  }

  /** Audio may only start from a user gesture, so every command routes here. */
  private gesture(runStarting = false): void {
    const started = now();
    this.audio.unlock();
    // [PRD 29] Music begins with the first gesture and runs from then on. Every
    // run brings in the next theme.
    if (runStarting) this.audio.startRunMusic();
    else this.audio.startMusic();
    this.lastUnlockMs = now() - started;
  }

  playSound(id: SoundId): void {
    this.audio.play(id);
  }

  /**
   * While blocked no run can start or resume, whatever asks for it: a tap, a
   * key or a controller. Set while a phone or tablet is held upright.
   */
  setPlayBlocked(blocked: boolean): void {
    this.playBlocked = blocked;
    if (blocked) this.pause();
  }

  /**
   * Starts a normal run, or today's challenge. The challenge is the same for
   * everyone: one course, standard movement speed and no revive.
   */
  startRun(daily = false): void {
    if (this.playBlocked) return;
    this.bankAbandonedRun();
    this.dailyDay = daily ? this.today : null;
    this.runSeed =
      this.dailyDay !== null
        ? dailySeed(this.dailyDay)
        : (this.seedOverride ?? ((Date.now() ^ (this.stats.totalRuns * 2654435761)) >>> 0));
    this.statsBeforeRun = this.stats;
    this.dealToday();
    this.announced.clear();
    this.unbanked = true;
    this.bridge.reset();
    this.renderer?.clearObstacles();
    this.game.setSensitivity(this.runSensitivity);
    this.game.startRun(this.runSeed, { revives: daily ? 0 : REVIVE.PER_RUN });
    this.recentreTilt();
    this.input?.clear();
    const { state } = this.machine;
    this.transition(state === 'MENU' || state === 'DAILY' ? 'PLAY' : 'RESTART');

    // Audio is unlocked after the current task, so the first frame of flight
    // can paint before the audio graph is built. Constructing an AudioContext
    // is usually a few milliseconds, but it was measured at 4.5 s on a machine
    // with no audio device, and starting the game must never wait on it.
    // Browsers gate audio on sticky user activation, which a gesture has
    // already granted by this point, so deferring is safe.
    this.deferAudioStart();
  }

  /** Starts another run of the same kind as the last. */
  restartRun(): void {
    this.startRun(this.dailyDay !== null);
  }

  get isDailyRun(): boolean {
    return this.dailyDay !== null;
  }

  private get runSensitivity(): number {
    return this.dailyDay !== null
      ? MOVEMENT.SENSITIVITY_DEFAULT
      : this.settings.movementSensitivity;
  }

  /** The results screen may offer to carry the last run on. */
  get canRevive(): boolean {
    return this.machine.state === 'GAME_OVER' && this.game.canRevive;
  }

  /**
   * Carries the crashed run on. This is the one place a revive is granted, so a
   * rewarded ad would go in front of this call.
   */
  revive(): void {
    this.gesture();
    if (this.playBlocked || !this.canRevive || !this.game.revive()) return;
    this.renderer?.clearObstacles();
    this.recentreTilt();
    this.input?.clear();
    this.audio.setDucked(false);
    this.audio.setCalm(false);
    this.audio.play('GAME_START');
    this.unbanked = true;
    this.transition('REVIVE');
  }

  private deferAudioStart(): void {
    setTimeout(() => {
      if (this.disposed) return;
      this.gesture(true);
      this.audio.setDucked(false);
      this.audio.play('GAME_START');
    }, 0);
  }

  /** The view behind the menu leans gently toward the mouse. */
  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || this.game.phase !== 'IDLE') return;
    this.renderer?.cameraController.setPointer(
      (event.clientX / window.innerWidth) * 2 - 1,
      1 - (event.clientY / window.innerHeight) * 2,
    );
  };

  /** Escape pauses a run, resumes it, or closes a screen opened from the menu. */
  handleEscape(): void {
    const state = this.machine.state;
    if (state !== 'PLAYING' && state !== 'PAUSED' && state !== 'MENU' && state !== 'GAME_OVER') {
      this.playSound('UI_CLICK');
      this.back();
    } else {
      this.togglePause();
    }
  }

  /** Analog steering from the on-screen joystick, each axis in [-1, 1], +Y up. */
  setTouchAxis(x: number, y: number): void {
    this.input?.setAxis(x, y);
  }

  togglePause(): void {
    if (this.machine.state === 'PLAYING') {
      this.audio.setDucked(true);
      this.transition('PAUSE');
    } else if (this.machine.state === 'PAUSED') {
      this.resume();
    }
  }

  /**
   * Pauses a run if one is in progress, and does nothing otherwise. Used when
   * the run can no longer be played as it is: focus lost, or a phone turned
   * to portrait.
   */
  pause(): void {
    if (this.machine.state !== 'PLAYING') return;
    this.audio.setDucked(true);
    this.input?.clear();
    this.transition('PAUSE');
  }

  resume(): void {
    this.gesture();
    if (this.playBlocked || this.machine.state !== 'PAUSED') return;
    this.audio.setDucked(false);
    this.recentreTilt();
    this.input?.clear();
    this.transition('RESUME');
  }

  returnToMenu(): void {
    this.gesture();
    this.bankAbandonedRun();
    this.dailyDay = null;
    this.dealToday();
    this.game.returnToMenu();
    this.renderer?.clearObstacles();
    this.bridge.reset();
    this.audio.stopAll();
    this.audio.setDucked(false);
    this.audio.setCalm(true);
    this.transition('MAIN_MENU');
  }

  openSettings(): void {
    this.gesture();
    this.transition('OPEN_SETTINGS');
  }

  openCredits(): void {
    this.gesture();
    this.transition('OPEN_CREDITS');
  }

  openDaily(): void {
    this.gesture();
    this.transition('OPEN_DAILY');
  }

  openMissions(): void {
    this.gesture();
    this.transition('OPEN_MISSIONS');
  }

  openShop(): void {
    this.gesture();
    this.transition('OPEN_SHOP');
  }

  back(): void {
    this.gesture();
    // Anything only being tried on comes off again.
    this.renderer?.setLook(this.progress.theme, this.progress.streak);
    this.transition('BACK');
  }

  /* -------------------------------------------------------------- *
   * Missions and the shop
   * -------------------------------------------------------------- */

  private setProgress(next: Progress): void {
    if (next === this.progress) return;
    this.progress = next;
    saveProgress(next);
    this.listener?.onProgressChange(next);
  }

  private dealToday(): void {
    this.setProgress(dealMissions(this.progress, this.today));
    this.progressBeforeRun = this.progress;
  }

  /**
   * Midnight has passed: new missions, unless a run is under way or could still
   * be revived. That run counts toward the missions it began with, and leaving
   * it deals the new ones.
   */
  startDay(): void {
    if (this.unbanked || this.machine.state === 'GAME_OVER') return;
    this.dealToday();
  }

  /** Shows a look on the tunnel behind the menu without owning it. */
  previewLook(kind: LookKind, id: string): void {
    this.renderer?.setLook(
      kind === 'theme' ? id : this.progress.theme,
      kind === 'streak' ? id : this.progress.streak,
    );
  }

  /** Puts on a look the player owns, or buys it if there is enough energy. */
  chooseLook(kind: LookKind, id: string): void {
    const bought = buyLook(this.progress, kind, id);
    this.audio.play(bought ? 'REWARD' : 'UI_CLICK');
    this.setProgress(bought ?? equipLook(this.progress, kind, id));
    this.progressBeforeRun = this.progress;
    this.renderer?.setLook(this.progress.theme, this.progress.streak);
  }

  private runStats(): RunStats {
    return buildRunStats(
      this.game.score,
      this.game.time,
      this.game.topSpeed,
      this.statsBeforeRun.bestScore,
    );
  }

  /**
   * A run left from the pause menu keeps the energy and mission progress it
   * earned. It is not a finished run, so statistics and the daily challenge
   * do not count it.
   */
  private bankAbandonedRun(): void {
    if (!this.unbanked) return;
    this.unbanked = false;
    this.setProgress(bankRun(this.progressBeforeRun, this.runStats()).progress);
  }

  /** Applies a settings change live and persists it immediately. */
  updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    this.settings = loadSettings();

    this.renderer?.applySettings(this.settings);
    this.game.setSensitivity(this.runSensitivity);
    this.applyTiltTuning();
    this.audio.setVolumes({
      master: this.settings.masterVolume,
      music: this.settings.musicVolume,
      sfx: this.settings.sfxVolume,
    });
    this.listener?.onSettingsChange(this.settings);
  }

  resetSettings(): void {
    this.updateSettings(DEFAULT_SETTINGS);
  }

  /* -------------------------------------------------------------- *
   * Tilt
   * -------------------------------------------------------------- */

  private applyTiltTuning(): void {
    this.tilt.setTuning({
      sensitivity: this.settings.tiltSensitivity,
      deadZone: this.settings.tiltDeadZone,
      invertX: this.settings.tiltInvertX,
      invertY: this.settings.tiltInvertY,
    });
    this.syncControl();
  }

  private resolveActive(): ActiveControl {
    return resolveControlMode(this.settings.controlMode, {
      touchPrimary: this.touchPrimary,
      tilt: this.tilt.status,
    });
  }

  /**
   * Resolves which source steers, starts or stops the sensor to match, gates
   * tilt into the input, and tells React if anything visible changed. Runs on
   * events only (settings, status, calibration), never per frame.
   */
  private syncControl(): void {
    // Before mount there is nothing to drive and nobody to tell.
    if (!this.input) return;
    const active = this.resolveActive();
    if (active === 'tilt') this.tilt.start();
    else if (this.tilt.isListening) this.tilt.stop();

    // Starting or stopping can change the status, and with it the answer.
    const resolved = this.resolveActive();
    this.input.setTiltEnabled(resolved === 'tilt' && this.tilt.calibrated);

    const next: ControlInfo = {
      active: resolved,
      status: this.tilt.status,
      calibrated: this.tilt.calibrated,
      touchPrimary: this.touchPrimary,
    };
    const previous = this.control;
    if (
      previous.active === next.active &&
      previous.status === next.status &&
      previous.calibrated === next.calibrated
    ) {
      return;
    }
    this.control = next;
    this.listener?.onControlChange(next);
  }

  /**
   * Readies tilt for a run. MUST be called synchronously inside the tap that
   * starts or resumes play, because iOS only shows its motion-access prompt
   * from a user gesture. Returns null when tilt is not wanted at all, so the
   * caller can carry on synchronously; otherwise resolves whether tilt will
   * steer (false after a refusal, and the game falls back to touch or keys).
   */
  prepareTilt(): Promise<boolean> | null {
    const wanted = this.settings.controlMode === 'tilt';
    if (!wanted || !tiltUsable(this.tilt.status)) return null;
    const access = this.tilt.needsPermission ? this.tilt.requestPermission() : Promise.resolve(true);
    return access.then((granted) => {
      this.syncControl();
      return granted && this.control.active === 'tilt';
    });
  }

  /**
   * ENABLE TILT in Settings: asks again after a refusal and retries a sensor
   * that previously gave nothing. Must be called from a user gesture.
   */
  enableTilt(): Promise<boolean> {
    this.tilt.reset();
    return this.tilt.requestPermission().then((granted) => {
      this.syncControl();
      return granted;
    });
  }

  /** The player gave up on tilt for this session; touch or keys take over. */
  disableTiltForSession(): void {
    this.tilt.markUnavailable();
    this.syncControl();
  }

  /** True when tilt will steer but has no neutral pose yet. */
  get needsCalibration(): boolean {
    return this.control.active === 'tilt' && !this.tilt.calibrated;
  }

  /**
   * Takes the current grip as neutral, where tilt steers and the device is
   * held still enough. Every start and resume does this, so a player who shifts
   * in their seat between runs never has to recalibrate.
   */
  recentreTilt(): boolean {
    return this.control.active === 'tilt' && this.tilt.recentre();
  }

  /** Live tilt steering for the Settings preview. Writes into `out`. */
  readTiltAim(out: { x: number; y: number }): void {
    out.x = this.tilt.aimX;
    out.y = this.tilt.aimY;
  }

  beginCalibration(): void {
    this.syncControl();
    this.tilt.beginCalibration();
  }

  finishCalibration(acceptUnsteady: boolean): CalibrationResult {
    const result = this.tilt.finishCalibration(acceptUnsteady);
    this.input?.clear();
    this.syncControl();
    return result;
  }

  cancelCalibration(): void {
    this.tilt.cancelCalibration();
  }

  /** Called by the engine once the impact sequence has finished. */
  private finishRun(): void {
    this.lastRun = this.runStats();
    this.stats = mergeStats(this.statsBeforeRun, this.lastRun);
    saveStats(this.stats);
    this.stats = loadStats();
    const { progress, report } = bankRun(this.progressBeforeRun, this.lastRun, this.dailyDay);
    this.unbanked = false;
    this.setProgress(progress);

    this.audio.play('GAME_OVER');
    this.audio.setCalm(true);
    this.listener?.onStatsChange(this.stats);
    this.listener?.onRunEnd(this.lastRun, report);
    if (this.machine.state === 'PLAYING') this.transition('DIE');
  }

  /* -------------------------------------------------------------- *
   * Diagnostics, used by the browser QA pass
   * -------------------------------------------------------------- */

  diagnostics(): Record<string, number | string> {
    return {
      state: this.machine.state,
      phase: this.game.phase,
      seed: this.runSeed,
      score: Math.round(this.game.score.score),
      combo: this.game.score.consecutiveClears,
      multiplier: this.game.score.combo,
      obstacles: this.game.world.activeCount,
      solids: this.game.world.activePartCount,
      drawCalls: this.renderer?.drawCalls ?? 0,
      materials: this.renderer?.materialCount ?? 0,
      quality: this.renderer?.activeQuality ?? 'none',
      hudPublishes: this.bridge.publishCount,
      frameSkips: this.loop.frameSkips,
      steps: this.loop.stepCount,
      audioSilent: this.audio.isSilent ? 1 : 0,
      audioNodes: this.audio.nodeCount,
      musicTheme: this.audio.themeId,
      musicBpm: Math.round(this.audio.musicBpm * 10) / 10,
      audioUnlockMs: Math.round(this.lastUnlockMs * 100) / 100,
      runStartedAt: this.game.runStartedAt,
      renderDistance: Math.round(this.game.renderDistance * 100) / 100,
      canRevive: this.canRevive ? 1 : 0,
      time: Math.round(this.game.time * 100) / 100,
      runEnergy: this.game.score.energy,
      energyCells: this.game.world.energy.cells.length,
      powers: this.game.score.powers,
      shield: this.game.powers.shield ? 1 : 0,
      magnet: Math.round(this.game.powers.magnet * 100) / 100,
      slow: Math.round(this.game.powers.slow * 100) / 100,
      energy: this.progress.energy,
      daily: this.dailyDay ?? '',
      theme: this.progress.theme,
      streak: this.progress.streak,
      impact: Math.round(this.game.impactProgress * 1000) / 1000,
      tunnelMenu: this.game.world.tunnel.profile.isMenu ? 1 : 0,
      fov: Math.round(this.renderer?.cameraController.currentFov ?? CAMERA.FOV_BASE),
      sensitivity: this.settings.movementSensitivity * MOVEMENT.MAX_LATERAL_SPEED,
      playerX: Math.round(this.game.player.x * 1000) / 1000,
      playerY: Math.round(this.game.player.y * 1000) / 1000,
      control: this.control.active,
      tiltStatus: this.control.status,
      tiltCalibrated: this.control.calibrated ? 1 : 0,
      gamepads: this.gamepadInfo.connected ? 1 : 0,
    };
  }
}
