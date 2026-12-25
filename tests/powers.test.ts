/**
 * Power-ups: when they come, what each does, and that a run stays fair and
 * reproducible with them.
 */

import { describe, expect, it } from 'vitest';
import { ENERGY } from '../src/config/EnergyConfig';
import { POWER, POWER_KINDS, type PowerKind } from '../src/config/PowerConfig';
import { Game, stepsForSeconds } from '../src/game/Game';
import type { InputState } from '../src/types';
import { AutopilotBot, DT, EnergyPilot, runBot } from './helpers';

const NONE: InputState = { up: false, down: false, left: false, right: false };
const CORNER: InputState = { up: true, down: false, left: true, right: false };

function started(seed: number): Game {
  const game = new Game({ seed });
  game.startRun(seed);
  return game;
}

/** Every power-up caught by a pilot that goes for them: kind and time. */
function caught(seed: number, seconds: number): Array<{ kind: PowerKind; at: number }> {
  const seen: Array<{ kind: PowerKind; at: number }> = [];
  const game = started(seed);
  game.setHooks({ onPower: (kind) => seen.push({ kind, at: game.time }) });
  runBot(game, new EnergyPilot(seed), seconds);
  return seen;
}

/** Flies cleanly for a while, then into whatever comes next. */
function crashInto(game: Game, seed: number, after: number): void {
  runBot(game, new AutopilotBot(seed, 0.1, 0, 0), after);
  for (let i = 0; i < stepsForSeconds(30) && game.phase === 'FLYING' && game.powers.shield; i += 1) {
    game.step(DT, CORNER);
  }
}

describe('power-ups', () => {
  it('start with a shield, come well apart, and bring every kind', () => {
    const kinds = new Set<PowerKind>();
    for (let seed = 1; seed <= 12; seed += 1) {
      const seen = caught(seed, 90);
      expect(seen.length, `seed ${seed}`).toBeGreaterThanOrEqual(3);
      expect(seen[0]!.kind).toBe('SHIELD');
      expect(seen[0]!.at).toBeLessThan(20);
      seen.forEach(({ kind, at }, i) => {
        kinds.add(kind);
        if (i > 0) expect(at - seen[i - 1]!.at).toBeGreaterThan(POWER.GAP_SECONDS_MIN - 3);
      });
    }
    expect([...kinds].sort()).toEqual([...POWER_KINDS].sort());
  });

  it('never offer a shield to a ship that has one', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const game = started(seed);
      game.setHooks({ onPower: (kind) => {
        if (kind === 'SHIELD') expect(caughtShield).toBe(false);
        if (kind === 'SHIELD') caughtShield = true;
      } });
      let caughtShield = false;
      // This pilot never crashes, so the first shield is never used.
      runBot(game, new EnergyPilot(seed), 90);
      expect(game.powers.shield).toBe(true);
    }
  });

  it('hang alone, never beside another cell', () => {
    const game = started(5);
    const input: InputState = { ...NONE };
    const bot = new AutopilotBot(5, 0.1, 0, 0);
    for (let i = 0; i < stepsForSeconds(90); i += 1) {
      game.step(DT, bot.input(game, input));
      const { cells } = game.world.energy;
      expect(cells.filter((cell) => cell.power).length).toBeLessThanOrEqual(1);
      for (const cell of cells) {
        if (!cell.power) continue;
        for (const other of cells) {
          if (other !== cell) expect(Math.abs(other.zeroDistance - cell.zeroDistance)).toBeGreaterThan(40);
        }
      }
    }
  });

  it('leave the obstacle course alone', () => {
    const course = (withPowers: boolean): string[] => {
      const game = started(31);
      const ids: string[] = [];
      const input: InputState = { ...NONE };
      const bot = withPowers ? new EnergyPilot(31) : new AutopilotBot(31, 0.1, 0, 0);
      while (game.time < 60) {
        game.step(DT, bot.input(game, input));
        for (const o of game.world.active) {
          if (o.id === ids.length + 1) ids.push(`${o.type} ${o.zeroDistance.toFixed(6)} ${o.plannedX.toFixed(6)}`);
        }
      }
      return ids;
    };
    const plain = course(false);
    expect(plain.length).toBeGreaterThan(20);
    const powered = course(true);
    const shared = Math.min(plain.length, powered.length);
    expect(powered.slice(0, shared)).toEqual(plain.slice(0, shared));
  });

  it('take nothing away from the energy to be had', () => {
    let powered = 0;
    let plain = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      for (const on of [true, false]) {
        const game = started(seed);
        if (!on) game.world.energy.allowPowers = false;
        runBot(game, new EnergyPilot(seed), 45);
        if (on) powered += game.score.energy;
        else plain += game.score.energy;
      }
    }
    expect(powered).toBeGreaterThan(plain * 0.9);
    expect(powered).toBeLessThan(plain * 1.3);
  });

  it('replay exactly', () => {
    const run = (): string => {
      const game = started(77);
      runBot(game, new EnergyPilot(77), 60);
      expect(game.score.powers).toBeGreaterThan(1);
      return game.snapshot();
    };
    expect(run()).toBe(run());
  });
});

describe('the shield', () => {
  it('takes one crash, smashes the obstacle and keeps the combo', () => {
    const game = started(9);
    const smashes: boolean[] = [];
    let ended = 0;
    game.setHooks({ onSmash: (broke) => smashes.push(broke), onRunEnded: () => (ended += 1) });
    game.powers.shield = true;
    crashInto(game, 9, 12);
    expect(smashes).toEqual([true]);
    expect(game.phase).toBe('FLYING');
    expect(game.powers.shield).toBe(false);
    expect(game.score.consecutiveClears).toBeGreaterThan(2);
    // Nothing solid is left where the ship is.
    for (const o of game.world.active) {
      if (o.state === 'APPROACHING') expect(o.z + o.depthHalf).toBeLessThan(0);
    }
    // It does not make the ship invincible: keep hitting things and it ends.
    for (let i = 0; i < stepsForSeconds(40) && !ended; i += 1) game.step(DT, CORNER);
    expect(ended).toBe(1);
    expect(smashes.length).toBeLessThanOrEqual(1 + POWER.GRACE_SMASHES);
  });

  it('leaves a fair way on, at every stage of a run', () => {
    let crashes = 0;
    let breaks = 0;
    for (const at of [8, 30, 60, 100]) {
      for (let seed = 1; seed <= 12; seed += 1) {
        const game = started(seed);
        game.powers.shield = true;
        crashInto(game, seed, at + seed * 0.3);
        if (game.phase !== 'FLYING' || game.powers.shield) continue;
        breaks += 1;
        const bot = new AutopilotBot(seed, 0.15, 0, 0);
        if (runBot(game, bot, 7).crashed) crashes += 1;
      }
    }
    expect(breaks).toBeGreaterThan(40);
    expect(crashes).toBeLessThanOrEqual(1);
  });
});

describe('slow motion', () => {
  it('slows the world and not the steering, then wears off exactly', () => {
    const slow = started(3);
    const plain = started(3);
    slow.powers.start('SLOW');
    const right: InputState = { ...NONE, right: true };
    for (let i = 0; i < 60; i += 1) {
      slow.step(DT, right);
      plain.step(DT, right);
    }
    expect(slow.player.x).toBe(plain.player.x);
    expect(slow.distance).toBeLessThan(plain.distance * 0.75);
    expect(slow.speed).toBeLessThan(plain.speed * 0.75);

    const ended: PowerKind[] = [];
    const game = started(3);
    game.setHooks({ onPowerEnd: (kind) => ended.push(kind) });
    game.powers.start('SLOW');
    runBot(game, new AutopilotBot(3, 0.1, 0, 0), POWER.SLOW_SECONDS + 3);
    expect(ended).toEqual(['SLOW']);
    expect(game.powers.rate).toBe(1);
    // The clock is still the one the obstacles were planned on.
    expect(game.distance).toBeCloseTo(game.difficulty.distanceAt(game.time), 9);
  });
});

describe('the magnet', () => {
  it('brings in energy from anywhere, twice over, but never through a wall', () => {
    let plain = 0;
    let pulled = 0;
    for (let seed = 1; seed <= 12; seed += 1) {
      for (const magnet of [false, true]) {
        const game = started(seed);
        game.setHooks({
          onEnergy: (pickup) => {
            if (!pickup.pulled) return;
            const base = pickup.core ? ENERGY.CORE_VALUE : ENERGY.CELL_VALUE;
            expect(pickup.value - (pickup.surge ? ENERGY.SURGE_VALUE : 0)).toBe(base * POWER.MAGNET_MULTIPLIER);
            const at = game.distance + pickup.ahead;
            for (const o of game.world.active) {
              if (o.state === 'APPROACHING') expect(o.zeroDistance).toBeGreaterThanOrEqual(at - 1e-6);
            }
          },
        });
        runBot(game, new AutopilotBot(seed, 0.1, 0, 0), 10);
        const before = game.score.energy;
        if (magnet) game.powers.start('MAGNET');
        runBot(game, new AutopilotBot(seed, 0.1, 0, 0), POWER.MAGNET_SECONDS);
        if (magnet) pulled += game.score.energy - before;
        else plain += game.score.energy - before;
      }
    }
    expect(pulled).toBeGreaterThan(12 * 12);
    expect(pulled).toBeGreaterThan(plain * 5);
  });
});

it('a crash, a revive and a new run end every power-up', () => {
  const game = started(9);
  runBot(game, new AutopilotBot(9, 0.1, 0, 0), 12);
  game.powers.start('SLOW');
  game.powers.start('MAGNET');
  for (let i = 0; i < stepsForSeconds(60) && game.phase !== 'ENDED'; i += 1) game.step(DT, CORNER);
  expect(game.revive()).toBe(true);
  expect(game.powers.rate).toBe(1);
  expect(game.powers.slow + game.powers.magnet).toBe(0);
  game.powers.start('SHIELD');
  game.startRun(9);
  expect(game.powers.shield).toBe(false);
});
