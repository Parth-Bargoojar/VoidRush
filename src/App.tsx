/**
 * TURBINE RUSH — the React root.
 *
 * React owns the screens and a HUD that updates from a 15 Hz snapshot. It never
 * touches per-frame simulation state: the only channel from the engine is
 * `GameBridge`, read here through `useSyncExternalStore`.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { VoidrushApp, type GamepadInfo } from './app/AppState';
import type { GamepadAction } from './input/GamepadInput';
import { DEFAULT_STATS } from './persistence/ScoreStorage';
import { DEFAULT_SETTINGS } from './persistence/SettingsStorage';
import type { LookKind } from './config/Looks';
import { createProgress, type Progress, type RunReport } from './progress/Progress';
import { Credits } from './ui/Credits';
import { Daily } from './ui/Daily';
import { GameOver } from './ui/GameOver';
import { HUD } from './ui/HUD';
import { MainMenu } from './ui/MainMenu';
import { Missions } from './ui/Missions';
import { PauseMenu } from './ui/PauseMenu';
import { RotateGate } from './ui/RotateGate';
import { SettingsMenu } from './ui/SettingsMenu';
import { Shop } from './ui/Shop';
import { TouchControls } from './ui/TouchControls';
import { useToday } from './ui/clock';
import { CalibrationOverlay } from './ui/CalibrationOverlay';
import { activate, closeTopDialog, cycleTab, navigate } from './ui/gamepadNav';
import { usePwa } from './pwa/pwa';
import { UpdateBanner } from './pwa/UpdateBanner';
import {
  canHover,
  enterFullscreen,
  landscapeRequired,
  lockLandscape,
  useRotateRequired,
  useTouchInput,
} from './ui/device';
import type { ControlInfo, GameState, PersistedStats, RunStats, Settings } from './types';
import './ui/ui.css';

const CANVAS_LABEL =
  'TURBINE RUSH gameplay area. Use W A S D, a game controller, device tilt or the on-screen joystick to move through incoming obstacles. Press P, Escape, Start or the pause button to pause.';

/** What happens once tilt calibration finishes. */
type AfterCalibration = Launch | 'return';
/** The ways into a run: normal, today's challenge, the same kind again, or carrying on. */
type Launch = 'start' | 'daily' | 'restart' | 'resume' | 'revive';

const INITIAL_CONTROL: ControlInfo = Object.freeze({
  active: 'keyboard' as const,
  status: 'off' as const,
  calibrated: false,
  touchPrimary: false,
});

const NO_GAMEPAD: GamepadInfo = Object.freeze({ connected: false, rumble: false });

export function App(): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const appRef = useRef<VoidrushApp | null>(null);

  const [state, setState] = useState<GameState>('MENU');
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [stats, setStats] = useState<PersistedStats>(DEFAULT_STATS);
  const [results, setResults] = useState<{ run: RunStats; report: RunReport } | null>(null);
  const [progress, setProgress] = useState<Progress>(createProgress);
  const [fatal, setFatal] = useState<string | null>(null);
  const [control, setControl] = useState<ControlInfo>(INITIAL_CONTROL);
  const [calibration, setCalibration] = useState<AfterCalibration | null>(null);
  const [gamepad, setGamepad] = useState<GamepadInfo>(NO_GAMEPAD);
  const [, setMountTick] = useState(0);
  // Read by the controller handler, which is registered once at mount.
  const calibrationRef = useRef<AfterCalibration | null>(null);
  useEffect(() => {
    calibrationRef.current = calibration;
  }, [calibration]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const app = new VoidrushApp();
    appRef.current = app;

    /**
     * Controller presses outside a run. They drive the screens the way a
     * keyboard does: move focus, press the focused button, close the dialog.
     */
    const onGamepadAction = (action: GamepadAction): void => {
      // Controller focus is moved from script, so mark it for the focus ring.
      document.body.dataset.input = 'gamepad';
      const calibrating = calibrationRef.current !== null;
      switch (action) {
        case 'up':
        case 'down':
        case 'left':
        case 'right': {
          const before = document.activeElement;
          if (navigate(action) && document.activeElement !== before && canHover()) {
            app.playSound('UI_HOVER');
          }
          break;
        }
        case 'confirm':
          activate();
          break;
        case 'back':
          // Close the topmost dialog through its own close button; otherwise
          // behave exactly like Escape (which does nothing on the main menu
          // or the results screen).
          if (!closeTopDialog() && !calibrating) app.handleEscape();
          break;
        case 'start': {
          const resume = document.querySelector<HTMLElement>('.pause-actions__resume');
          if (!calibrating && app.state === 'PAUSED' && resume) resume.click();
          else if (
            !calibrating &&
            ['SETTINGS', 'CREDITS', 'MISSIONS', 'SHOP'].includes(app.state)
          ) {
            if (!closeTopDialog()) app.handleEscape();
          } else activate();
          break;
        }
        case 'prevTab':
          cycleTab(-1);
          break;
        case 'nextTab':
          cycleTab(1);
          break;
      }
    };

    const ok = app.mount(canvas, {
      onStateChange: setState,
      onSettingsChange: setSettings,
      onStatsChange: setStats,
      onRunEnd: (run, report) => setResults({ run, report }),
      onProgressChange: setProgress,
      onFatal: setFatal,
      onControlChange: setControl,
      onGamepadAction,
      onGamepadChange: setGamepad,
    });
    // Force one render so the screens can read the now-mounted controller.
    setMountTick((tick) => tick + 1);
    if (!ok) return () => app.dispose();

    return () => {
      app.dispose();
      appRef.current = null;
    };
  }, []);

  const app = appRef.current;

  // The single subscription that carries engine state into React, at 15 Hz.
  const snapshot = useSyncExternalStore(
    app ? app.bridge.subscribe : EMPTY_SUBSCRIBE,
    app ? app.bridge.getSnapshot : EMPTY_SNAPSHOT,
    app ? app.bridge.getSnapshot : EMPTY_SNAPSHOT,
  );

  // Midnight deals new missions, also to a game left open overnight.
  const today = useToday();
  useEffect(() => {
    appRef.current?.startDay();
  }, [today]);

  const touchDetected = useTouchInput();
  const { updateReady } = usePwa();
  const tiltSteering = control.active === 'tilt';
  // Tilt replaces the joystick unless the player forced the stick on as well.
  const showTouchControls =
    (settings.touchControls === 'on' ||
      (settings.touchControls === 'auto' && (touchDetected || control.touchPrimary))) &&
    (!tiltSteering || settings.touchControls === 'on');

  // Phones and tablets play in landscape only. Turned upright mid-run, the run
  // pauses behind the rotate screen; turned back, it waits on the pause menu
  // rather than dropping the player straight into an obstacle.
  const rotateRequired = useRotateRequired();
  useEffect(() => {
    appRef.current?.setPlayBlocked(rotateRequired);
  }, [rotateRequired]);

  // Stop the page panning or bouncing under a thumb during a run, while menus
  // keep their normal scrolling (see body[data-state] in ui.css).
  useEffect(() => {
    document.body.dataset.state = state;
  }, [state]);

  // The controller focus ring stays until the mouse, touch or keyboard is used.
  useEffect(() => {
    const clear = (): void => {
      if (document.body.dataset.input) delete document.body.dataset.input;
    };
    window.addEventListener('pointerdown', clear, true);
    window.addEventListener('keydown', clear, true);
    return () => {
      window.removeEventListener('pointerdown', clear, true);
      window.removeEventListener('keydown', clear, true);
    };
  }, []);

  // On a touchscreen, mouseenter fires as part of a tap and would double every
  // click sound, so hover feedback is only for real hovering pointers.
  const hover = useCallback(() => {
    if (canHover()) appRef.current?.playSound('UI_HOVER');
  }, []);
  const steer = useCallback((x: number, y: number) => appRef.current?.setTouchAxis(x, y), []);
  const click = useCallback(<T,>(action: (instance: VoidrushApp) => T) => {
    return (): void => {
      const instance = appRef.current;
      if (!instance) return;
      instance.playSound('UI_CLICK');
      action(instance);
    };
  }, []);

  /**
   * Starts, resumes or revives a run, calibrating tilt first when it has no neutral
   * pose. Must run synchronously inside the tap: `prepareTilt` makes the iOS
   * motion-access request before anything else can spend the gesture. Without
   * tilt it completes synchronously, exactly as before.
   */
  const launch = useCallback((instance: VoidrushApp, next: Launch) => {
    const go = (): void => {
      if (instance.needsCalibration) setCalibration(next);
      else enterRun(instance, next);
    };
    const tilt = instance.prepareTilt();
    if (tilt) void tilt.then(go);
    else go();
  }, []);

  const afterCalibration = (instance: VoidrushApp, next: AfterCalibration): void => {
    setCalibration(null);
    if (next !== 'return') enterRun(instance, next);
  };

  /** Leaves the menu for a run. */
  const takeOff = (instance: VoidrushApp, next: Launch): void => {
    // Motion access first: iOS prompts only from an unspent gesture.
    launch(instance, next);
    // Phones lose a fifth of the screen to browser chrome; take it back while
    // the tap still counts as a user gesture, and hold the screen in landscape
    // so tilting the phone mid-run cannot flip the view.
    if (landscapeRequired()) void lockLandscape();
    else if (touchDetected) void enterFullscreen();
  };

  // Tilt was wanted but cannot be used: say why, and that touch has taken over.
  const tiltWanted = settings.controlMode === 'tilt';
  const controlNote = !tiltWanted
    ? null
    : control.status === 'denied'
      ? 'Motion access denied · steering by touch. Enable it in Settings.'
      : control.status === 'unavailable'
        ? 'No tilt sensor responded · steering by touch.'
        : null;
  const pauseNote =
    tiltSteering && control.status === 'lost'
      ? 'Tilt signal lost. Hold your device normally and resume, or steer by touch.'
      : tiltSteering && !control.calibrated
        ? 'Screen rotated. Tilt recalibrates when you resume.'
        : null;

  if (fatal !== null) {
    return (
      <>
        <canvas ref={canvasRef} aria-label={CANVAS_LABEL} />
        <div className="fatal" role="alert">
          <h1 className="fatal__title">Unable to start</h1>
          <p className="fatal__body">
            Your browser or graphics hardware does not support the required graphics features.
            Please try the latest version of Chrome.
          </p>
          <p className="caption">{fatal}</p>
          <button
            type="button"
            className="button button--primary"
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        </div>
      </>
    );
  }

  const canvas = (
    <canvas
      ref={canvasRef}
      aria-label={CANVAS_LABEL}
      tabIndex={-1}
      onContextMenu={(event) => event.preventDefault()}
    />
  );

  // Instead of the other screens, not over them, so nothing behind can be used.
  if (rotateRequired) {
    return (
      <>
        {canvas}
        <RotateGate
          midRun={state === 'PLAYING' || state === 'PAUSED'}
          onClick={() => appRef.current?.playSound('UI_CLICK')}
        />
      </>
    );
  }

  return (
    <>
      {canvas}

      {state === 'PLAYING' && showTouchControls && (
        <TouchControls
          mode={settings.joystickMode}
          side={settings.joystickSide}
          size={settings.joystickSize}
          sensitivity={settings.joystickSensitivity}
          onAxis={steer}
        />
      )}

      {state === 'PLAYING' && (
        <HUD snapshot={snapshot} onPause={click((instance) => instance.togglePause())} />
      )}

      {state === 'MENU' && calibration === null && (
        <MainMenu
          stats={stats}
          progress={progress}
          today={today}
          touch={showTouchControls}
          tilt={tiltSteering}
          gamepad={gamepad.connected}
          controlNote={controlNote}
          side={settings.joystickSide}
          onPlay={click((instance) => takeOff(instance, 'start'))}
          onDaily={click((instance) => instance.openDaily())}
          onMissions={click((instance) => instance.openMissions())}
          onShop={click((instance) => instance.openShop())}
          onSettings={click((instance) => instance.openSettings())}
          onCredits={click((instance) => instance.openCredits())}
          onInstallClick={() => appRef.current?.playSound('UI_CLICK')}
          onHover={hover}
        />
      )}

      {state === 'PAUSED' && calibration === null && (
        <PauseMenu
          score={snapshot.score}
          timeSeconds={snapshot.timeSeconds}
          missions={app?.missionsNow() ?? []}
          tilt={tiltSteering}
          note={pauseNote}
          onResume={click((instance) => launch(instance, 'resume'))}
          onRestart={click((instance) => launch(instance, 'restart'))}
          onMainMenu={click((instance) => instance.returnToMenu())}
          onSettings={click((instance) => instance.openSettings())}
          onRecalibrate={click(() => setCalibration('return'))}
          onUseTouch={click((instance) => instance.disableTiltForSession())}
          onHover={hover}
        />
      )}

      {state === 'GAME_OVER' && results && calibration === null && (
        <GameOver
          run={results.run}
          report={results.report}
          progress={progress}
          canRevive={app?.canRevive ?? false}
          onRevive={click((instance) => launch(instance, 'revive'))}
          onRestart={click((instance) => launch(instance, 'restart'))}
          onMainMenu={click((instance) => instance.returnToMenu())}
          onHover={hover}
        />
      )}

      {state === 'SETTINGS' && calibration === null && (
        <SettingsMenu
          settings={settings}
          touch={touchDetected}
          control={control}
          gamepad={gamepad}
          onChange={(patch) => {
            const instance = appRef.current;
            if (!instance) return;
            instance.updateSettings(patch);
            // Choosing Tilt is itself a tap, so iOS can show its motion prompt
            // now and the preview works straight away.
            if (patch.controlMode === 'tilt') void instance.prepareTilt();
          }}
          readTilt={(out) => appRef.current?.readTiltAim(out)}
          centreTilt={() => appRef.current?.recentreTilt() ?? false}
          onEnableTilt={click((instance) => void instance.enableTilt())}
          onRecalibrate={click((instance) => {
            if (instance.controlInfo.active === 'tilt') setCalibration('return');
          })}
          onReset={click((instance) => instance.resetSettings())}
          onBack={click((instance) => instance.back())}
          onHover={hover}
        />
      )}

      {state === 'DAILY' && calibration === null && app && (
        <Daily
          progress={progress}
          today={today}
          onFly={click((instance) => takeOff(instance, 'daily'))}
          onBack={click((instance) => instance.back())}
          onHover={hover}
        />
      )}

      {state === 'MISSIONS' && (
        <Missions
          progress={progress}
          today={today}
          onBack={click((instance) => instance.back())}
          onHover={hover}
        />
      )}

      {state === 'SHOP' && (
        <Shop
          progress={progress}
          onPreview={(kind: LookKind, id: string) => {
            appRef.current?.playSound('UI_CLICK');
            appRef.current?.previewLook(kind, id);
          }}
          onChoose={(kind: LookKind, id: string) => appRef.current?.chooseLook(kind, id)}
          onBack={click((instance) => instance.back())}
          onHover={hover}
        />
      )}

      {state === 'CREDITS' && (
        <Credits onBack={click((instance) => instance.back())} onHover={hover} />
      )}

      {calibration !== null && app && (
        <CalibrationOverlay
          onBegin={() => app.beginCalibration()}
          onFinish={(acceptUnsteady) => app.finishCalibration(acceptUnsteady)}
          onComplete={() => afterCalibration(app, calibration)}
          onCancel={() => {
            app.cancelCalibration();
            setCalibration(null);
          }}
          onUseTouch={() => {
            app.playSound('UI_CLICK');
            app.disableTiltForSession();
            afterCalibration(app, calibration);
          }}
        />
      )}

      {/* Only on safe screens: an update never lands over an active run. */}
      {updateReady &&
        calibration === null &&
        (state === 'MENU' || state === 'PAUSED' || state === 'GAME_OVER') && (
          <UpdateBanner midRun={state === 'PAUSED'} />
        )}
    </>
  );
}

function enterRun(instance: VoidrushApp, next: Launch): void {
  if (next === 'start') instance.startRun();
  else if (next === 'daily') instance.startRun(true);
  else if (next === 'restart') instance.restartRun();
  else if (next === 'revive') instance.revive();
  else instance.resume();
}

/** Placeholders used for the single render before the controller exists. */
const EMPTY_SUBSCRIBE = (): (() => void) => () => undefined;
const EMPTY_SNAPSHOT = (): ReturnType<VoidrushApp['bridge']['getSnapshot']> => FALLBACK_SNAPSHOT;
const FALLBACK_SNAPSHOT = Object.freeze({
  score: 0,
  combo: 1,
  speed: 0,
  timeSeconds: 0,
  tier: 'INTRO' as const,
  visualIntensity: 0,
  survivalMultiplier: 1,
  energy: 0,
  energyCharge: 0,
  shield: false,
  magnet: 0,
  slow: 0,
  events: Object.freeze([]),
});
