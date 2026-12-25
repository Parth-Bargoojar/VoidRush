/**
 * TURBINE RUSH — missions, the daily challenge and their rewards.
 *
 * Three missions a day, replaced at the player's midnight. A mission either
 * adds up over the day's runs (`total`) or has to be done in a single one
 * (`best`). Each kind gets harder every time it is completed, but never more
 * than about a quarter of an hour's flying: it has to be possible in its day.
 */

import { frozen } from './frozen';

export type MissionKind =
  | 'clear'
  | 'energy'
  | 'near'
  | 'time'
  | 'combo'
  | 'thread'
  | 'score'
  | 'daily'
  | 'close'
  | 'power';

export interface MissionSpec {
  readonly kind: MissionKind;
  readonly counts: 'total' | 'best';
  /** Target per level. The last one repeats. */
  readonly targets: readonly number[];
  readonly label: (target: string, one: boolean) => string;
}

const spec = (
  kind: MissionKind,
  counts: MissionSpec['counts'],
  targets: readonly number[],
  label: MissionSpec['label'],
): MissionSpec => Object.freeze({ kind, counts, targets: Object.freeze([...targets]), label });

/** In the order they are handed out. The first three open the game, so they are easy. */
export const MISSIONS: readonly MissionSpec[] = Object.freeze([
  spec('clear', 'total', [15, 50, 120, 250, 500], (n) => `Clear ${n} obstacles`),
  spec('energy', 'total', [15, 60, 120, 200, 300], (n) => `Collect ${n} energy`),
  spec('near', 'total', [3, 15, 40, 75, 120], (n) => `Get ${n} near misses`),
  spec('time', 'best', [20, 40, 60, 90, 120, 180], (n) => `Survive ${n} seconds in one run`),
  spec('combo', 'best', [10, 20, 35, 50, 75, 100], (n) => `Reach a ×${n} combo`),
  spec('thread', 'total', [1, 3, 6, 10, 15], (n, one) =>
    one ? 'Thread the narrow slot of a split gate' : `Thread the narrow slot of ${n} split gates`,
  ),
  spec('score', 'best', [15_000, 40_000, 80_000, 150_000, 300_000, 600_000], (n) => `Score ${n} in one run`),
  spec('daily', 'total', [1, 2, 3], (n, one) =>
    one ? 'Fly the daily challenge' : `Fly the daily challenge ${n} times`,
  ),
  spec('close', 'total', [2, 5, 10, 15, 25], (n) => `Get ${n} near misses by a hair`),
  spec('power', 'total', [2, 5, 10, 15, 25], (n) => `Catch ${n} power-ups`),
]);

export const PROGRESS = frozen({
  ACTIVE_MISSIONS: 3,
  /** Energy paid per mission level. The last one repeats. */
  MISSION_REWARDS: Object.freeze([30, 50, 80, 120, 160, 200]),
  /** Energy for the first daily run of a day, growing with the streak. */
  DAILY_REWARD: 40,
  DAILY_REWARD_PER_DAY: 10,
  DAILY_REWARD_MAX_DAYS: 7,
});
