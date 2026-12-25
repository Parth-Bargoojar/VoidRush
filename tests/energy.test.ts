/**
 * Energy cells must be free to ignore, safe to take, and invisible to the
 * obstacle course: the same seed gives the same obstacles as it always has.
 */

import { describe, expect, it } from 'vitest';
import { ENERGY } from '../src/config/EnergyConfig';
import { WORLD } from '../src/config/GameConfig';
import { Game, stepsForSeconds } from '../src/game/Game';
import { EnergyField } from '../src/world/EnergyField';
import type { InputState } from '../src/types';
import { AutopilotBot, DT, makeGenerator, runBot } from './helpers';

/** Every cell planned for the first `count` obstacles, with its obstacle. */
function plan(seed: number, count: number) {
  const { generator } = makeGenerator(seed);
  const field = new EnergyField();
  field.reset(seed);
  const placed: Array<{ obstacle: ReturnType<typeof generator.generate>; cells: EnergyField['cells'] }> = [];
  for (let i = 0; i < count; i += 1) {
    const obstacle = generator.generate();
    const flight = generator.lastRequest!;
    field.plan(obstacle, {
      fromX: flight.prevX,
      fromY: flight.prevY,
      fromTime: flight.prevTCross,
      lateralSpeed: flight.lateralSpeed,
    });
    placed.push({ obstacle, cells: field.cells.map((cell) => ({ ...cell })) });
    // Empties the field but keeps where the next trail may start.
    while (field.cells.length > 0) field.cells.pop();
  }
  return placed;
}

describe('energy cells', () => {
  it('leave the obstacle course exactly as it was', () => {
    const game = new Game({ seed: 12 });
    game.startRun(12);
    game.step(DT);
    const { generator } = makeGenerator(12);
    for (const live of game.world.active) {
      const alone = generator.generate();
      expect([live.type, live.plannedX, live.plannedY, live.zeroDistance]).toEqual([
        alone.type, alone.plannedX, alone.plannedY, alone.zeroDistance,
      ]);
    }
    expect(game.world.active.length).toBeGreaterThan(3);
  });

  it('are the same for the same seed and different for another', () => {
    const cells = (seed: number): string => JSON.stringify(plan(seed, 60).map((entry) => entry.cells));
    expect(cells(4)).toBe(cells(4));
    expect(cells(4)).not.toBe(cells(5));
  });

  it('never sit in a wall, in reach of the ship and clear of every obstacle', () => {
    let trail = 0;
    let risky = 0;
    for (let seed = 1; seed <= 30; seed += 1) {
      for (const { obstacle, cells } of plan(seed, 120)) {
        for (const cell of cells) {
          expect(Math.abs(cell.x)).toBeLessThanOrEqual(WORLD.PLAYER_CLAMP);
          expect(Math.abs(cell.y)).toBeLessThanOrEqual(WORLD.PLAYER_CLAMP);
          // Where the obstacle is as the cell reaches the player.
          const z = cell.zeroDistance - obstacle.zeroDistance;
          const t = obstacle.tCross + z / obstacle.plannedSpeed;
          const air = obstacle.distanceToSolid(cell.x, cell.y, 0, t, z) - WORLD.PLAYER_RADIUS;
          expect(air, `${obstacle.type} seed ${seed}`).toBeGreaterThan(0);
          if (cell.risky) {
            risky += 1;
            expect(air).toBeGreaterThanOrEqual(ENERGY.RISK_CLEARANCE - 1e-6);
            expect(obstacle.tCross).toBeGreaterThanOrEqual(ENERGY.RISK_FROM_SECONDS);
          } else {
            trail += 1;
          }
        }
      }
    }
    expect(trail).toBeGreaterThan(500);
    expect(risky).toBeGreaterThan(200);
  });

  it('can be flown through in a straight line at the risky spot', () => {
    let flown = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      for (const { obstacle, cells } of plan(seed, 100)) {
        const cell = cells.find((item) => item.risky);
        if (!cell) continue;
        flown += 1;
        for (let z = -obstacle.depthHalf - 1; z <= obstacle.depthHalf + 1; z += 0.25) {
          const air =
            obstacle.distanceToSolid(cell.x, cell.y, 0, obstacle.tCross + z / obstacle.plannedSpeed, z) -
            WORLD.PLAYER_RADIUS;
          expect(air, `${obstacle.type} seed ${seed}`).toBeGreaterThan(0);
        }
      }
    }
    expect(flown).toBeGreaterThan(100);
  });

  it('are collected once by flying through them and missed from further away', () => {
    const field = new EnergyField();
    const player = { x: 0, y: 0, vx: 0, vy: 0, prevX: 0, prevY: 0 };
    const cell = { x: 1, y: 0, zeroDistance: 10, value: 5, risky: true };
    field.cells.push({ ...cell }, { ...cell, x: ENERGY.COLLECT_RADIUS + 0.1 }, { ...cell, zeroDistance: 30 });
    field.step(9, 9.9, player);
    expect(field.collected).toBe(0);
    field.step(9.9, 10.1, player);
    expect(field.collected).toBe(5);
    expect(field.cells.length).toBe(1);
    field.step(10.1, 10.3, player);
    expect(field.collected).toBe(0);
  });

  it('add up over a run, reach the hooks, and are cleared by a revive', () => {
    const game = new Game({ seed: 9 });
    let heard = 0;
    let longest = 0;
    game.setHooks({
      onEnergy: (value, chain) => {
        heard += value;
        longest = Math.max(longest, chain);
      },
    });
    game.startRun(9);
    const bot = new AutopilotBot(9, 0.15, 0, 0);
    runBot(game, bot, 40);
    expect(game.phase).toBe('FLYING');
    expect(game.score.energy).toBeGreaterThan(20);
    expect(heard).toBe(game.score.energy);
    expect(longest).toBeGreaterThan(1);

    const corner: InputState = { up: true, down: false, left: true, right: false };
    for (let i = 0; i < stepsForSeconds(60) && game.phase !== 'ENDED'; i += 1) game.step(DT, corner);
    const kept = game.score.energy;
    game.revive();
    expect(game.score.energy).toBe(kept);
    expect(game.world.energy.cells.length).toBe(0);
    game.startRun(9);
    expect(game.score.energy).toBe(0);
  });

  it('never outgrow the renderer', () => {
    const game = new Game({ seed: 21 });
    game.startRun(21);
    let most = 0;
    const input: InputState = { up: false, down: false, left: false, right: false };
    const bot = new AutopilotBot(21, 0.15, 0, 0);
    for (let i = 0; i < stepsForSeconds(120); i += 1) {
      game.step(DT, bot.input(game, input));
      most = Math.max(most, game.world.energy.cells.length);
    }
    expect(most).toBeGreaterThan(5);
    expect(most).toBeLessThan(ENERGY.MAX_CELLS);
  });
});
