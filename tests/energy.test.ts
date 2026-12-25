/**
 * Energy cells must be free to ignore, safe to take, and invisible to the
 * obstacle course: the same seed gives the same obstacles as it always has.
 */

import { describe, expect, it } from 'vitest';
import { ENERGY } from '../src/config/EnergyConfig';
import { WORLD } from '../src/config/GameConfig';
import { Game, stepsForSeconds, type EnergyPickup } from '../src/game/Game';
import { EnergyField, catchRadius } from '../src/world/EnergyField';
import type { InputState } from '../src/types';
import { AutopilotBot, DT, EnergyPilot, makeGenerator, runBot } from './helpers';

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

  it('come one at a time, never in a row', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      let last = -Infinity;
      for (const { obstacle, cells } of plan(seed, 120)) {
        expect(cells.length).toBeLessThanOrEqual(1);
        if (cells.length === 0) continue;
        expect(obstacle.tCross - last).toBeGreaterThanOrEqual(ENERGY.GAP_SECONDS_MIN);
        last = obstacle.tCross;
      }
      // But they do keep coming.
      expect(last).toBeGreaterThan(30);
    }
  });

  it('never sit in a wall, and stay in reach of the ship', () => {
    let open = 0;
    let cores = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      for (const { obstacle, cells } of plan(seed, 120)) {
        for (const cell of cells) {
          expect(Math.abs(cell.x)).toBeLessThanOrEqual(WORLD.PLAYER_CLAMP);
          expect(Math.abs(cell.y)).toBeLessThanOrEqual(WORLD.PLAYER_CLAMP);
          // Where the obstacle is as the cell reaches the player.
          const z = cell.zeroDistance - obstacle.zeroDistance;
          const t = obstacle.tCross + z / obstacle.plannedSpeed;
          const air = obstacle.distanceToSolid(cell.x, cell.y, 0, t, z) - WORLD.PLAYER_RADIUS;
          expect(air, `${obstacle.type} seed ${seed}`).toBeGreaterThan(0);
          if (cell.core) {
            cores += 1;
            expect(air).toBeGreaterThanOrEqual(ENERGY.CORE_CLEARANCE - 1e-6);
            expect(obstacle.tCross).toBeGreaterThanOrEqual(ENERGY.CORE_FROM_SECONDS);
          } else {
            open += 1;
          }
        }
      }
    }
    expect(open).toBeGreaterThan(300);
    expect(cores).toBeGreaterThan(200);
  });

  it('put a core out of reach of the middle of the opening, on a line that can be flown', () => {
    let flown = 0;
    for (let seed = 1; seed <= 30; seed += 1) {
      for (const { obstacle, cells } of plan(seed, 100)) {
        const cell = cells.find((item) => item.core);
        if (!cell) continue;
        flown += 1;
        const opening = obstacle.getOpenings(obstacle.tCross)[0]!;
        expect(Math.hypot(cell.x - opening.cx, cell.y - opening.cy)).toBeGreaterThan(ENERGY.CORE_RADIUS);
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

  it.each([false, true])('are caught once, while still ahead and in view (core: %s)', (core) => {
    const field = new EnergyField();
    const at = (x: number) => ({ x, y: 0, vx: 0, vy: 0, prevX: x, prevY: 0 });
    const inside = catchRadius(core) - 0.05;
    field.cells.push({ x: 0, y: 0, zeroDistance: 100, core });
    field.step(50, 60, at(inside));
    expect(field.caught).toBeNull();
    const reach = 60 * (core ? ENERGY.CORE_CATCH_SECONDS : ENERGY.CELL_CATCH_SECONDS);
    field.step(100 - reach + 0.1, 60, at(inside));
    expect(field.caught).toMatchObject({ core });
    expect(field.cells.length).toBe(0);
    field.step(100, 60, at(inside));
    expect(field.caught).toBeNull();

    // Just outside, it goes by.
    field.cells.push({ x: 0, y: 0, zeroDistance: 100, core });
    field.step(99.9, 60, at(inside + 0.1));
    expect(field.cells.length).toBe(1);
    field.step(100.1, 60, at(inside + 0.1));
    expect(field.caught).toBeNull();
    expect(field.cells.length).toBe(0);
  });

  it('reward steering for them, without costing the run', () => {
    let ignored = 0;
    let collected = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      const lazy = new Game({ seed });
      lazy.startRun(seed);
      runBot(lazy, new AutopilotBot(seed, 0.1, 0, 0), 45);
      ignored += lazy.score.energy;
      const keen = new Game({ seed });
      keen.startRun(seed);
      runBot(keen, new EnergyPilot(seed), 45);
      expect(keen.phase, `seed ${seed}`).toBe('FLYING');
      collected += keen.score.energy;
    }
    expect(collected).toBeGreaterThan(20 * 35);
    expect(ignored).toBeLessThan(collected * 0.2);
  });

  it('surge on every fifth, which pays extra', () => {
    const game = new Game({ seed: 9 });
    const seen: EnergyPickup[] = [];
    game.setHooks({ onEnergy: (pickup) => seen.push({ ...pickup }) });
    game.startRun(9);
    runBot(game, new EnergyPilot(9), 60);
    expect(seen.length).toBeGreaterThan(10);
    seen.forEach((pickup, i) => {
      expect(pickup.charge).toBe((i % ENERGY.CHARGE_CELLS) + 1);
      expect(pickup.surge).toBe(pickup.charge === ENERGY.CHARGE_CELLS);
      expect(pickup.value).toBe(
        (pickup.core ? ENERGY.CORE_VALUE : ENERGY.CELL_VALUE) + (pickup.surge ? ENERGY.SURGE_VALUE : 0),
      );
      // Still in front of the camera, so the catch can be seen.
      expect(pickup.ahead).toBeGreaterThan(1.5);
    });
    expect(game.score.energy).toBe(seen.reduce((sum, pickup) => sum + pickup.value, 0));
    expect(game.energyCharge).toBe(seen.length % ENERGY.CHARGE_CELLS);
  });

  it('are kept over a crash, cleared ahead by a revive, and start again with a run', () => {
    const game = new Game({ seed: 9 });
    game.startRun(9);
    runBot(game, new EnergyPilot(9), 40);
    const corner: InputState = { up: true, down: false, left: true, right: false };
    for (let i = 0; i < stepsForSeconds(60) && game.phase !== 'ENDED'; i += 1) game.step(DT, corner);
    const kept = game.score.energy;
    const { energyCharge } = game;
    expect(kept).toBeGreaterThan(20);
    game.revive();
    expect(game.score.energy).toBe(kept);
    expect(game.energyCharge).toBe(energyCharge);
    expect(game.world.energy.cells.length).toBe(0);
    game.startRun(9);
    expect(game.score.energy).toBe(0);
    expect(game.energyCharge).toBe(0);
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
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThan(ENERGY.MAX_CELLS);
  });
});
