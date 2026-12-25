/**
 * Energy cells must be free to ignore, safe to take, and invisible to the
 * obstacle course: the same seed gives the same obstacles as it always has.
 */

import { describe, expect, it } from 'vitest';
import { ENERGY } from '../src/config/EnergyConfig';
import { WORLD } from '../src/config/GameConfig';
import { POWER } from '../src/config/PowerConfig';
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
      let lastPower = -Infinity;
      for (const { obstacle, cells } of plan(seed, 120)) {
        expect(cells.length).toBeLessThanOrEqual(1);
        if (cells.length === 0) continue;
        const sincePower = obstacle.tCross - lastPower;
        if (cells[0]!.power) {
          expect(obstacle.tCross - last).toBeGreaterThanOrEqual(POWER.APART_SECONDS);
          expect(sincePower).toBeGreaterThanOrEqual(POWER.GAP_SECONDS_MIN);
          lastPower = obstacle.tCross;
          continue;
        }
        expect(sincePower).toBeGreaterThanOrEqual(POWER.APART_SECONDS);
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
            expect(air + WORLD.PLAYER_RADIUS).toBeGreaterThanOrEqual(ENERGY.CORE_CLEARANCE - 1e-6);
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

  it('are never swallowed by an obstacle, moving or not, at any time on the way', () => {
    let checked = 0;
    for (let seed = 1; seed <= 30; seed += 1) {
      for (const { obstacle, cells } of plan(seed, 100)) {
        for (const cell of cells) {
          checked += 1;
          // A core's whole ring stays clear, and an open cell's gem.
          const room = cell.core ? ENERGY.CORE_RADIUS : ENERGY.CELL_SIZE * 1.35;
          const z = cell.zeroDistance - obstacle.zeroDistance;
          for (let t = obstacle.tCross - 5; t <= obstacle.tCross + 0.1; t += 0.05) {
            expect(
              obstacle.distanceToSolid(cell.x, cell.y, 0, t, z),
              `${obstacle.type} seed ${seed}`,
            ).toBeGreaterThan(room);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  describe.each([false, true])('touching one (core: %s)', (core) => {
    const at = (x: number, y = 0) => ({ x, y, vx: 0, vy: 0, prevX: x, prevY: y });
    const radius = catchRadius(core);
    const field = (): EnergyField => {
      const made = new EnergyField();
      made.cells.push({ x: 0, y: 0, zeroDistance: 100, core, power: null });
      return made;
    };

    it('catches anywhere inside the ring, once, and nowhere outside it', () => {
      for (let angle = 0; angle < 6.2; angle += 0.4) {
        for (const [reach, taken] of [[radius - 0.05, true], [radius + 0.05, false]] as const) {
          const made = field();
          let count = 0;
          for (let distance = 90; distance < 105; distance += 0.25) {
            made.step(distance, at(Math.cos(angle) * reach, Math.sin(angle) * reach));
            if (made.caught) count += 1;
          }
          expect(count).toBe(taken ? 1 : 0);
          expect(made.cells.length).toBe(0);
        }
      }
    });

    it('waits until the ship is there, at every speed', () => {
      for (const speed of [30, 60, 120]) {
        const made = field();
        let distance = 60;
        while (!made.caught) made.step((distance += speed / 120), at(0));
        expect(100 - distance).toBeLessThanOrEqual(ENERGY.CATCH_AHEAD);
        // Still in front of the camera, so the catch can be seen.
        expect(100 - distance).toBeGreaterThan(1.5);
      }
    });

    it('counts coming in from the side at the last moment', () => {
      const made = field();
      // Slides in at full lateral speed, only reaching the ring as it goes by.
      for (let i = 0; i < 40 && !made.caught; i += 1) {
        const distance = 97 + i * 0.25;
        made.step(distance, at(Math.max(radius - 0.3, radius + (98.9 - distance) * 0.4)));
      }
      expect(made.caught).not.toBeNull();
    });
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
    const seen: Array<EnergyPickup & { times: number }> = [];
    game.setHooks({
      onEnergy: (pickup) =>
        seen.push({ ...pickup, times: game.powers.hasMagnet ? POWER.MAGNET_MULTIPLIER : 1 }),
    });
    game.startRun(9);
    runBot(game, new EnergyPilot(9), 60);
    expect(seen.length).toBeGreaterThan(10);
    seen.forEach((pickup, i) => {
      expect(pickup.charge).toBe((i % ENERGY.CHARGE_CELLS) + 1);
      expect(pickup.surge).toBe(pickup.charge === ENERGY.CHARGE_CELLS);
      expect(pickup.value).toBe(
        (pickup.core ? ENERGY.CORE_VALUE : ENERGY.CELL_VALUE) * pickup.times +
          (pickup.surge ? ENERGY.SURGE_VALUE : 0),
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
