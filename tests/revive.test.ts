/**
 * Carrying a run on after a crash: what is kept, what is lost, and that the
 * way ahead is fair wherever and however fast the player crashed.
 */

import { describe, expect, it } from 'vitest';
import { REVIVE } from '../src/config/GameConfig';
import { Game, stepsForSeconds } from '../src/game/Game';
import type { InputState } from '../src/types';
import { AutopilotBot, DT, runBot } from './helpers';

const CORNER: InputState = { up: true, down: false, left: true, right: false };

/** Flies well for `seconds`, then steers into the wall until the run ends. */
function crashAfter(seed: number, seconds: number): Game {
  const game = new Game({ seed });
  game.startRun(seed);
  runBot(game, new AutopilotBot(seed, 0.15, 0, 0), seconds);
  expect(game.phase, `seed ${seed} should survive ${seconds} s`).toBe('FLYING');
  finish(game);
  return game;
}

function finish(game: Game): void {
  for (let i = 0; i < stepsForSeconds(60) && game.phase !== 'ENDED'; i += 1) {
    game.step(DT, CORNER);
  }
  expect(game.phase).toBe('ENDED');
}

describe('revive', () => {
  it('keeps score, time and distance, and breaks the combo', () => {
    const game = crashAfter(3, 30);
    const { time, distance } = game;
    const { score, obstaclesCleared, nearMisses, maxCombo } = game.score;
    expect(maxCombo).toBeGreaterThan(5);

    expect(game.canRevive).toBe(true);
    expect(game.revive()).toBe(true);

    expect(game.phase).toBe('FLYING');
    expect(game.impactProgress).toBe(0);
    expect(game.time).toBe(time);
    expect(game.distance).toBe(distance);
    expect(game.score).toMatchObject({ score, obstaclesCleared, nearMisses, maxCombo });
    expect(game.score.consecutiveClears).toBe(0);
    expect(game.score.combo).toBe(1);
  });

  it('is offered once per run, and again on the next run', () => {
    const game = crashAfter(3, 15);
    game.revive();
    finish(game);
    expect(game.canRevive).toBe(false);
    expect(game.revive()).toBe(false);
    expect(game.phase).toBe('ENDED');

    game.startRun(3);
    runBot(game, new AutopilotBot(3, 0.15, 0, 0), 15);
    finish(game);
    expect(game.canRevive).toBe(true);
  });

  it('is not offered for a very short run, mid-run, in the menu or after a fault', () => {
    const short = new Game({ seed: 5 });
    short.startRun(5);
    finish(short);
    expect(short.time).toBeLessThan(REVIVE.MIN_RUN_SECONDS);
    expect(short.canRevive).toBe(false);

    const game = new Game({ seed: 3 });
    expect(game.canRevive).toBe(false);
    game.startRun(3);
    runBot(game, new AutopilotBot(3, 0.15, 0, 0), 15);
    expect(game.canRevive).toBe(false);
    game.abortRun();
    expect(game.phase).toBe('ENDED');
    expect(game.canRevive).toBe(false);

    const left = crashAfter(3, 15);
    left.returnToMenu();
    expect(left.canRevive).toBe(false);
  });

  it('gives clear air first, then obstacles that can be flown, at any speed', () => {
    for (const seconds of [15, 60, 130]) {
      for (const seed of [2, 3, 9, 14]) {
        // Even without steering, nothing arrives while the player settles.
        const idle = crashAfter(seed, seconds);
        idle.revive();
        for (let i = 0; i < stepsForSeconds(REVIVE.CLEAR_SECONDS - 0.5); i += 1) idle.step(DT);
        expect(idle.phase, `seed ${seed} at ${seconds} s hit something at once`).toBe('FLYING');
        expect(idle.world.activeCount).toBeGreaterThan(0);

        // Steering from the start, from the corner it crashed in, it flies on.
        const game = crashAfter(seed, seconds);
        const revivedAt = game.time;
        game.revive();
        const cleared = game.score.obstaclesCleared;
        runBot(game, new AutopilotBot(seed, 0.15, 0, 0), 20);
        expect(game.phase, `seed ${seed} at ${seconds} s was unfair`).toBe('FLYING');
        expect(game.time).toBeCloseTo(revivedAt + 20, 5);
        expect(game.score.obstaclesCleared).toBeGreaterThan(cleared + 5);
      }
    }
  });

  it('is deterministic', () => {
    const play = (): string => {
      const game = crashAfter(9, 20);
      game.revive();
      runBot(game, new AutopilotBot(9, 0.15, 0, 0), 20);
      return game.snapshot();
    };
    expect(play()).toBe(play());
  });
});
