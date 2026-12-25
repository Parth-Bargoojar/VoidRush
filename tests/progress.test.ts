/**
 * What a player keeps between runs: missions, energy, unlocked looks and the
 * daily streak, and that a revived or damaged record never cheats them.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { STREAKS, THEMES } from '../src/config/Looks';
import { MISSIONS, PROGRESS } from '../src/config/ProgressConfig';
import { loadProgress, normaliseProgress, saveProgress } from '../src/persistence/ProgressStorage';
import { setStorageBackend } from '../src/persistence/Storage';
import { dailySeed, dayKey, daysBetween, isDayKey } from '../src/progress/Daily';
import {
  bankRun,
  buyLook,
  createProgress,
  currentStreak,
  dailyOffer,
  equipLook,
  missionTarget,
  missionViews,
  nextUnlock,
  refreshMissions,
  type MissionRun,
  type Progress,
} from '../src/progress/Progress';

const RUN: MissionRun = {
  score: 5000, timeSeconds: 12, maxCombo: 5, obstaclesCleared: 5,
  nearMisses: 1, closeCalls: 0, threads: 0, energy: 7, powers: 0,
};

beforeEach(() => {
  const map = new Map<string, string>();
  setStorageBackend({
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  });
});

describe('missions', () => {
  it('start with three different easy ones', () => {
    const { missions } = createProgress();
    expect(missions.map((slot) => slot.kind)).toEqual(['clear', 'energy', 'near']);
    expect(missions.length).toBe(PROGRESS.ACTIVE_MISSIONS);
  });

  it('add up over runs, pay once when done, and are then replaced by harder ones', () => {
    let progress = bankRun(createProgress(), RUN).progress;
    expect(progress.energy).toBe(7);
    expect(missionViews(progress).map((mission) => mission.progress)).toEqual([5, 7, 1]);

    const { progress: after, report } = bankRun(progress, { ...RUN, obstaclesCleared: 40 });
    expect(report.missions[0]).toMatchObject({ kind: 'clear', progress: 15, target: 15, done: true });
    expect(report.missionReward).toBe(30);
    expect(after.energy).toBe(7 + 7 + 30);

    // A finished mission cannot pay again.
    expect(bankRun(after, { ...RUN, nearMisses: 0, energy: 0, obstaclesCleared: 400 }).report.missionReward).toBe(0);
    progress = refreshMissions(after);
    expect(progress.missions[0]).toMatchObject({ kind: 'time', progress: 0, done: false });
    expect(progress.levels.clear).toBe(1);
    expect(refreshMissions(progress)).toBe(progress);
  });

  it('need single-run goals done in one run', () => {
    const base: Progress = {
      ...createProgress(),
      missions: [{ kind: 'time', level: 0, progress: 0, done: false }],
    };
    const once = bankRun(base, { ...RUN, timeSeconds: 15 }).progress;
    const twice = bankRun(once, { ...RUN, timeSeconds: 12 }).progress;
    expect(twice.missions[0]).toMatchObject({ progress: 15, done: false });
    expect(bankRun(twice, { ...RUN, timeSeconds: 20.4 }).progress.missions[0]!.done).toBe(true);
  });

  it('count a revived run once', () => {
    const before = createProgress();
    bankRun(before, RUN);
    const revived = { ...RUN, energy: 12, obstaclesCleared: 9 };
    const { progress } = bankRun(before, revived);
    expect(progress.energy).toBe(12);
    expect(progress.missions[0]!.progress).toBe(9);
  });

  it('keep coming, all different, however many are done', () => {
    let progress = createProgress();
    const everything: MissionRun = {
      score: 1e7, timeSeconds: 1e4, maxCombo: 1e4, obstaclesCleared: 1e4,
      nearMisses: 1e4, closeCalls: 1e4, threads: 1e4, energy: 1e4, powers: 1e4,
    };
    const seen = new Set<string>();
    for (let day = 1; day <= 60; day += 1) {
      const key = new Date(Date.UTC(2027, 0, day)).toISOString().slice(0, 10);
      progress = refreshMissions(bankRun(progress, everything, key).progress);
      const kinds = progress.missions.map((slot) => slot.kind);
      expect(new Set(kinds).size).toBe(PROGRESS.ACTIVE_MISSIONS);
      for (const slot of progress.missions) {
        seen.add(slot.kind);
        expect(missionTarget(slot)).toBeGreaterThan(0);
      }
    }
    expect(seen.size).toBe(MISSIONS.length);
  });

  it('get harder at every level', () => {
    for (const { targets } of MISSIONS) {
      for (let i = 1; i < targets.length; i += 1) expect(targets[i]).toBeGreaterThan(targets[i - 1]!);
    }
  });
});

describe('daily challenge', () => {
  it('uses the local date, and one course per date', () => {
    expect(dayKey(new Date(2026, 11, 5, 23, 59))).toBe('2026-12-05');
    expect(dailySeed('2026-12-25')).toBe(dailySeed('2026-12-25'));
    const seeds = new Set(Array.from({ length: 365 }, (_, i) => dailySeed(`day-${i}`)));
    expect(seeds.size).toBe(365);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2);
    for (const bad of [null, 5, '', '2026-13-40', '26-1-1']) expect(isDayKey(bad)).toBe(false);
  });

  it('grows the streak on consecutive days and starts again after a missed one', () => {
    let progress = createProgress();
    const fly = (day: string, score = 100) => {
      const result = bankRun(progress, { ...RUN, energy: 0, score }, day);
      progress = result.progress;
      return result.report;
    };
    expect(fly('2027-01-01')).toMatchObject({ dailyReward: 40, daily: { streak: 1, best: 100, previousBest: 0 } });
    // Flying again the same day pays nothing more but can raise the best.
    expect(fly('2027-01-01', 300)).toMatchObject({ dailyReward: 0, daily: { streak: 1, best: 300, previousBest: 100 } });
    expect(fly('2027-01-01', 200).daily!.best).toBe(300);
    expect(fly('2027-01-02')).toMatchObject({ dailyReward: 50, daily: { streak: 2, best: 100 } });
    expect(currentStreak(progress.daily, '2027-01-03')).toBe(2);
    expect(currentStreak(progress.daily, '2027-01-04')).toBe(0);
    expect(fly('2027-01-04')).toMatchObject({ dailyReward: 40, daily: { streak: 1 } });
  });

  it('neither pays again nor loses the streak when the clock is set back', () => {
    const progress = bankRun(createProgress(), RUN, '2027-01-05').progress;
    expect(dailyOffer(progress.daily, '2027-01-04')).toEqual({ flown: true, streak: 1, reward: 0 });
    const back = bankRun(progress, RUN, '2027-01-04');
    expect(back.report.dailyReward).toBe(0);
    expect(back.progress.daily).toEqual(progress.daily);
  });

  it('caps the reward', () => {
    const daily = { day: '2027-01-05', best: 1, streak: 400 };
    expect(dailyOffer(daily, '2027-01-06').reward).toBe(100);
  });
});

describe('unlocks', () => {
  it('are bought once, only with enough energy, and put on', () => {
    const poor = { ...createProgress(), energy: THEMES[1]!.price - 1 };
    expect(buyLook(poor, 'theme', THEMES[1]!.id)).toBeNull();
    expect(equipLook(poor, 'theme', THEMES[1]!.id)).toBe(poor);

    const rich = { ...poor, energy: THEMES[1]!.price + 5 };
    const bought = buyLook(rich, 'theme', THEMES[1]!.id)!;
    expect(bought).toMatchObject({ energy: 5, theme: THEMES[1]!.id });
    expect(buyLook({ ...bought, energy: 1e6 }, 'theme', THEMES[1]!.id)).toBeNull();
    expect(buyLook({ ...bought, energy: 1e6 }, 'streak', 'nope')).toBeNull();
    expect(equipLook(bought, 'theme', THEMES[0]!.id).theme).toBe(THEMES[0]!.id);
  });

  it('point at the cheapest one left, until none is', () => {
    let progress: Progress = { ...createProgress(), energy: 1e6 };
    expect(nextUnlock(progress)!.name).toBe('Sparks');
    for (const item of THEMES.slice(1)) progress = buyLook(progress, 'theme', item.id)!;
    for (const item of STREAKS.slice(1)) progress = buyLook(progress, 'streak', item.id)!;
    expect(nextUnlock(progress)).toBeNull();
  });
});

describe('progress storage', () => {
  it('survives a round trip', () => {
    let progress = bankRun({ ...createProgress(), energy: 500 }, RUN, '2027-01-01').progress;
    progress = refreshMissions(buyLook(progress, 'streak', 'sparks')!);
    saveProgress(progress);
    expect(loadProgress()).toEqual(progress);
  });

  it('repairs anything damaged and never throws', () => {
    for (const junk of [null, 5, 'x', [], {}, { missions: 'x', daily: 7, levels: [] }]) {
      expect(normaliseProgress(junk)).toEqual(createProgress());
    }
    const repaired = normaliseProgress({
      energy: -5,
      themes: ['ember', 'hacked'],
      theme: 'neon',
      streak: 'prism',
      missions: [{ kind: 'clear', level: 1, progress: 1e12 }, { kind: 'clear' }, { kind: 'bogus' }, null],
      daily: { day: 'yesterday', best: 3, streak: 9 },
      next: 1e6,
    });
    expect(repaired.energy).toBe(0);
    expect(repaired.themes).toEqual(['spectrum', 'ember']);
    // Not owned, so not worn.
    expect(repaired.theme).toBe('spectrum');
    expect(repaired.streak).toBe('dust');
    expect(repaired.missions[0]).toMatchObject({ kind: 'clear', level: 1, progress: 50 });
    expect(new Set(repaired.missions.map((slot) => slot.kind)).size).toBe(3);
    expect(repaired.daily.day).toBeNull();
  });
});
