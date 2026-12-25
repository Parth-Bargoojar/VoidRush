/**
 * TURBINE RUSH — the film set for the store videos, loaded in a page by
 * store-videos.ts. It flies real runs of the real game under its own clock, so
 * every frame can take as long as it needs: the simulation, the renderer, the
 * HUD and the HUD's animations all move on by exactly one frame at a time.
 */

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { GameBridge } from '../src/app/GameBridge';
import { ENERGY } from '../src/config/EnergyConfig';
import type { PowerKind } from '../src/config/PowerConfig';
import { NEAR_MISS_REWARD } from '../src/config/ScoreConfig';
import { Game } from '../src/game/Game';
import { DEFAULT_SETTINGS } from '../src/persistence/SettingsStorage';
import { Renderer } from '../src/rendering/Renderer';
import type { InputState } from '../src/types';
import { HUD } from '../src/ui/HUD';
import { FilmPilot } from './store-pilot';
import '../src/index.css';
import '../src/ui/ui.css';

export interface Shot {
  seed: number;
  /** Seconds of play at which the shot starts and ends. */
  from: number;
  to: number;
  theme: string;
  streak: string;
  /** Run time from which the pilot flies into the wall, to use up a shield. */
  crashAt?: number;
  /** Opens on the cover, which rushes away into the tunnel. */
  opening?: boolean;
}

export interface OpeningArt {
  picture: string;
  title: string;
  end: readonly [number, number];
}

const FPS = 60;
const DT = 1 / 120;
/** Flown on screen before the shot, so the view and the HUD have settled. */
const SETTLE_SECONDS = 1.5;
/** The game is drawn at this many times the size of the video, then brought down. */
const OVERSAMPLE = 2;

/** The opening, in seconds: the cover holds, then the view dives into it. */
const HOLD = 0.25;
const DIVE = 0.75;
/** The world waits behind the cover until the view is about to reach it. */
const WAIT = HOLD + DIVE * 0.6;

const POWER_LABEL: Readonly<Record<PowerKind, string>> = {
  SHIELD: 'SHIELD: +1 LIFE',
  MAGNET: 'MAGNET: ENERGY ×2',
  SLOW: 'SLOW MOTION',
};

/* A clock of our own for what the HUD leaves to the browser. */
let clock = 0;
let nextTimer = 1e6;
const timers = new Map<number, { at: number; run: () => void }>();
const born = new WeakMap<Animation, number>();
const browserTimeout = window.setTimeout.bind(window);
const browserClear = window.clearTimeout.bind(window);
window.setTimeout = ((run: () => void, delay = 0, ...rest: unknown[]) => {
  if (delay < 30) return browserTimeout(run, delay, ...rest);
  nextTimer += 1;
  timers.set(nextTimer, { at: clock + delay, run });
  return nextTimer;
}) as typeof window.setTimeout;
window.clearTimeout = ((id?: number) => {
  if (id !== undefined && !timers.delete(id)) browserClear(id);
}) as typeof window.clearTimeout;

/** Moves timers, transitions and animations on to the current time. */
function runClock(): void {
  for (const [id, timer] of [...timers]) {
    if (timer.at > clock) continue;
    timers.delete(id);
    flushSync(timer.run);
  }
  for (const animation of document.getAnimations()) {
    let start = born.get(animation);
    if (start === undefined) {
      start = clock;
      born.set(animation, start);
      animation.pause();
    }
    const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
    if (clock - start >= end) animation.finish();
    else animation.currentTime = clock - start;
  }
}

const tick = (): Promise<void> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve();
    port2.postMessage(null);
  });

const smooth = (t: number): number => t * t * (3 - 2 * t);
const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));

export async function film(shot: Shot, art: OpeningArt | null): Promise<number> {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const ratio = window.devicePixelRatio;
  document.body.innerHTML = `
    <style>
      html, body { margin: 0; background: #000; overflow: hidden; }
      #stage { position: fixed; width: ${width}px; height: ${height}px; visibility: hidden; }
      #view, #hud, #opening, #opening > * { position: fixed; inset: 0; width: 100%; height: 100%; }
      #opening { overflow: hidden; }
    </style>
    <canvas id="stage"></canvas>
    <canvas id="view" width="${width * ratio}" height="${height * ratio}"></canvas>
    <div id="hud"></div>
    <div id="opening"></div>`;
  const find = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const stage = find<HTMLCanvasElement>('stage');
  const view = find<HTMLCanvasElement>('view').getContext('2d')!;
  view.imageSmoothingQuality = 'high';

  const renderer = new Renderer(stage);
  // It would lower the quality, as frames filmed one by one come slowly.
  (renderer as unknown as { trackFrameCost: () => void }).trackFrameCost = () => undefined;
  renderer.applySettings({ ...DEFAULT_SETTINGS, quality: 'ultra' });
  renderer.resize(width * OVERSAMPLE, height * OVERSAMPLE);
  renderer.setLook(shot.theme, shot.streak);

  const game = new Game({ seed: shot.seed });
  const bridge = new GameBridge();
  const pilot = new FilmPilot(shot.seed, shot.crashAt);
  const input: InputState = { up: false, down: false, left: false, right: false };
  let rolling = false;
  const show = (act: () => void): void => {
    if (rolling) act();
  };
  // The same as AppState does, without the sound.
  game.setHooks({
    onShake: (amount) => show(() => renderer.cameraController.addShake(amount)),
    onNearMiss: (tier, points) => {
      if (tier === 'NONE') return;
      bridge.emit('NEAR_MISS', 'NEAR MISS', points || NEAR_MISS_REWARD[tier], game.time);
    },
    onBonus: (label, points) => bridge.emit('BONUS', label, points, game.time),
    onComboMilestone: (n) => bridge.emit('COMBO', `COMBO ×${n}`, n, game.time),
    onSurvivalMilestone: (n, label) => bridge.emit('MILESTONE', label, n, game.time),
    onEnergy: (pickup) => {
      show(() => renderer.collectEnergy(pickup, game.time, game.difficulty.speedAt(game.time)));
      if (pickup.surge) bridge.emit('SURGE', 'SURGE', ENERGY.SURGE_VALUE, game.time);
    },
    onPower: (kind, pickup) => {
      show(() => renderer.collectPower(kind, pickup, game.time));
      bridge.emit('POWER', POWER_LABEL[kind], 0, game.time);
    },
    onSmash: (broke) => {
      show(() => renderer.smash(broke, game.time));
      if (broke) bridge.emit('POWER', 'SHIELD SAVED YOU', 0, game.time);
    },
  });

  const root = createRoot(find('hud'));
  const publish = (): void => {
    bridge.publish(
      {
        score: game.score.score,
        combo: game.score.consecutiveClears,
        speed: game.speed,
        timeSeconds: game.time,
        tier: game.state.tier,
        visualIntensity: game.state.visualIntensity,
        survivalMultiplier: game.score.survivalMultiplier,
        energy: game.score.energy,
        energyCharge: game.energyCharge,
        shield: game.powers.shield,
        magnet: game.powers.magnet,
        slow: game.powers.slow,
      },
      game.time,
    );
    flushSync(() => root.render(<HUD snapshot={bridge.getSnapshot()} onPause={() => undefined} />));
  };

  let steps = 0;
  const step = (): void => {
    game.step(DT, pilot.input(game, input));
    steps += 1;
    if (game.phase !== 'FLYING') throw new Error(`the run ended at ${game.time.toFixed(2)} s`);
  };
  game.startRun(shot.seed);
  while (steps * DT < shot.from - SETTLE_SECONDS) step();
  rolling = true;
  renderer.cameraController.reset(game.player);
  for (let i = 0; i < 4; i += 1) renderer.render(game, 2, false);

  const opening = find('opening');
  let picture: HTMLImageElement | null = null;
  let title: HTMLImageElement | null = null;
  let light: HTMLElement | null = null;
  if (shot.opening && art) {
    const [x, y] = art.end;
    picture = Object.assign(new Image(), { src: art.picture });
    title = Object.assign(new Image(), { src: art.title });
    light = document.createElement('div');
    picture.style.transformOrigin = `${x * 100}% ${y * 100}%`;
    light.style.background = `radial-gradient(circle at ${x * 100}% ${y * 100}%, #f2fcff 0%, #9fe2ff 30%, #2f8dff 75%, #1450c8 100%)`;
    await Promise.all([picture.decode(), title.decode()]);
    opening.append(picture, light, title);
  }

  let frame = 0;
  const advance = async (): Promise<void> => {
    step();
    step();
    clock += 1000 / FPS;
    if (frame % 4 === 0) publish();
    frame += 1;
    runClock();
    await tick();
    runClock();
    renderer.render(game, 1 / FPS, false);
    view.drawImage(stage, 0, 0, view.canvas.width, view.canvas.height);
  };
  while (steps * DT < shot.from) await advance();

  const total = Math.round((shot.to - shot.from + (picture ? WAIT : 0)) * FPS);
  let shown = 0;
  (window as unknown as { nextFrame: () => Promise<void> }).nextFrame = async () => {
    const t = shown / FPS;
    shown += 1;
    if (picture && title && light) {
      const dive = clamp01((t - HOLD) / DIVE);
      const rush = dive ** 3;
      picture.style.transform = `scale(${1 + 0.02 * smooth(clamp01(t / HOLD)) * (t > 0 ? 1 : 0) + 7 * rush})`;
      title.style.transform = `scale(${1 + 5 * dive ** 2.4})`;
      title.style.opacity = String(1 - smooth(clamp01((dive - 0.35) / 0.45)));
      title.style.filter = dive > 0 ? `blur(${10 * dive ** 2}px)` : 'none';
      light.style.opacity = String(0.6 * smooth(clamp01((dive - 0.5) / 0.42)));
      const gone = smooth(clamp01((t - HOLD - DIVE * 0.9) / 0.22));
      opening.style.opacity = String(1 - gone);
      if (gone >= 1) opening.style.display = 'none';
    }
    if (!picture || t >= WAIT) await advance();
  };
  return total;
}
