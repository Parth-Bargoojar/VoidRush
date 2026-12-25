/**
 * TURBINE RUSH — everything a player keeps between runs apart from settings and
 * lifetime statistics: energy, unlocked looks, missions and the daily streak.
 *
 * Pure functions over an immutable value. A run is always banked onto the
 * progress from before it started, so banking the same run again after a
 * revive replaces the first result instead of counting twice.
 */

import { STREAKS, THEMES, type LookKind } from '../config/Looks';
import { MISSIONS, PROGRESS, type MissionKind, type MissionSpec } from '../config/ProgressConfig';
import type { RunStats } from '../types';
import { formatNumber } from '../utils/MathUtils';
import { daysBetween } from './Daily';

export interface MissionSlot {
  readonly kind: MissionKind;
  readonly level: number;
  /** Progress from finished runs. */
  readonly progress: number;
  /** Completed and paid; replaced before the next run. */
  readonly done: boolean;
}

export interface DailyRecord {
  /** The last day flown, or null before the first. */
  readonly day: string | null;
  /** Best score on that day. */
  readonly best: number;
  /** Days in a row up to and including that day. */
  readonly streak: number;
}

export interface Progress {
  readonly energy: number;
  readonly themes: readonly string[];
  readonly streaks: readonly string[];
  readonly theme: string;
  readonly streak: string;
  readonly missions: readonly MissionSlot[];
  /** How many times each kind has been completed. */
  readonly levels: Readonly<Partial<Record<MissionKind, number>>>;
  /** Index into MISSIONS of the next kind to hand out. */
  readonly next: number;
  readonly daily: DailyRecord;
}

/** The parts of a run that missions read. */
export type MissionRun = Pick<
  RunStats,
  'score' | 'timeSeconds' | 'maxCombo' | 'obstaclesCleared' | 'nearMisses' | 'closeCalls' | 'threads' | 'energy' | 'powers'
>;

export interface MissionView {
  kind: MissionKind;
  label: string;
  progress: number;
  target: number;
  reward: number;
  done: boolean;
}

export interface RunReport {
  /** Energy picked up in flight. */
  collected: number;
  /** Energy paid by missions completed in this run. */
  missionReward: number;
  /** Energy paid for the first daily run of the day. */
  dailyReward: number;
  missions: readonly MissionView[];
  /** Set for a daily challenge run. */
  daily: { best: number; previousBest: number; streak: number } | null;
}

function specOf(kind: MissionKind): MissionSpec {
  return MISSIONS.find((item) => item.kind === kind)!;
}

const at = (values: readonly number[], index: number): number =>
  values[Math.min(index, values.length - 1)]!;

export function missionTarget(slot: Pick<MissionSlot, 'kind' | 'level'>): number {
  return at(specOf(slot.kind).targets, slot.level);
}

export function missionReward(level: number): number {
  return at(PROGRESS.MISSION_REWARDS, level);
}

/** Hands out missions until every slot holds one that is still to be done. */
export function refreshMissions(progress: Progress): Progress {
  if (progress.missions.length === PROGRESS.ACTIVE_MISSIONS && !progress.missions.some((slot) => slot.done)) {
    return progress;
  }
  const slots: Array<MissionSlot | null> = Array.from(
    { length: PROGRESS.ACTIVE_MISSIONS },
    (_, i) => {
      const slot = progress.missions[i];
      return slot && !slot.done ? slot : null;
    },
  );
  let next = progress.next;
  for (let i = 0; i < slots.length; i += 1) {
    if (slots[i]) continue;
    // More kinds than slots, so this always finds one.
    while (slots.some((slot) => slot?.kind === MISSIONS[next % MISSIONS.length]!.kind)) next += 1;
    const { kind } = MISSIONS[next % MISSIONS.length]!;
    slots[i] = { kind, level: progress.levels[kind] ?? 0, progress: 0, done: false };
    next += 1;
  }
  return { ...progress, missions: slots as MissionSlot[], next: next % MISSIONS.length };
}

export function createProgress(): Progress {
  return refreshMissions({
    energy: 0,
    themes: [THEMES[0]!.id],
    streaks: [STREAKS[0]!.id],
    theme: THEMES[0]!.id,
    streak: STREAKS[0]!.id,
    missions: [],
    levels: {},
    next: 0,
    daily: { day: null, best: 0, streak: 0 },
  });
}

function runValue(kind: MissionKind, run: MissionRun, newDay: boolean): number {
  switch (kind) {
    case 'clear':
      return run.obstaclesCleared;
    case 'energy':
      return run.energy;
    case 'near':
      return run.nearMisses;
    case 'time':
      return Math.floor(run.timeSeconds);
    case 'combo':
      return run.maxCombo;
    case 'thread':
      return run.threads;
    case 'score':
      return Math.round(run.score);
    case 'close':
      return run.closeCalls;
    case 'power':
      return run.powers;
    case 'daily':
      return newDay ? 1 : 0;
  }
}

/** A mission's progress with the given run added. */
export function missionProgress(slot: MissionSlot, run: MissionRun | null, newDay = false): number {
  if (!run || slot.done) return slot.progress;
  const value = runValue(slot.kind, run, newDay);
  return specOf(slot.kind).counts === 'total' ? slot.progress + value : Math.max(slot.progress, value);
}

/** The missions as a screen shows them, with a run in flight counted in. */
export function missionViews(progress: Progress, run: MissionRun | null = null): MissionView[] {
  return progress.missions.map((slot) => {
    const target = missionTarget(slot);
    const value = Math.min(target, missionProgress(slot, run));
    return {
      kind: slot.kind,
      label: specOf(slot.kind).label(formatNumber(target), target === 1),
      progress: value,
      target,
      reward: missionReward(slot.level),
      done: slot.done || value >= target,
    };
  });
}

export function dailyRewardFor(streak: number): number {
  const days = Math.min(Math.max(1, streak), PROGRESS.DAILY_REWARD_MAX_DAYS);
  return PROGRESS.DAILY_REWARD + PROGRESS.DAILY_REWARD_PER_DAY * (days - 1);
}

/** The streak as it stands today: it survives until a whole day is missed. */
export function currentStreak(daily: DailyRecord, today: string): number {
  if (daily.day === null) return 0;
  return daysBetween(daily.day, today) <= 1 ? daily.streak : 0;
}

/** The best score on today's course; zero if it has not been flown yet. */
export function dailyBest(daily: DailyRecord, today: string): number {
  return daily.day === today ? daily.best : 0;
}

/** The streak and reward that the next daily run today would bring. */
export function dailyOffer(daily: DailyRecord, today: string): { flown: boolean; streak: number; reward: number } {
  // A clock set back must neither pay twice nor lose the streak.
  const flown = daily.day !== null && daysBetween(daily.day, today) <= 0;
  const streak = flown ? daily.streak : currentStreak(daily, today) + 1;
  return { flown, streak, reward: flown ? 0 : dailyRewardFor(streak) };
}

/**
 * Adds a run to the progress from before it. `day` is set for a finished daily
 * challenge run. Quitting a run banks it too, without a day.
 */
export function bankRun(
  before: Progress,
  run: MissionRun,
  day: string | null = null,
): { progress: Progress; report: RunReport } {
  const offer = day === null ? null : dailyOffer(before.daily, day);
  const newDay = offer !== null && !offer.flown;
  const levels: Partial<Record<MissionKind, number>> = { ...before.levels };
  let missionPay = 0;

  const missions = before.missions.map((slot): MissionSlot => {
    if (slot.done) return slot;
    const target = missionTarget(slot);
    const value = Math.min(target, missionProgress(slot, run, newDay));
    if (value < target) return { ...slot, progress: value };
    missionPay += missionReward(slot.level);
    levels[slot.kind] = slot.level + 1;
    return { ...slot, progress: value, done: true };
  });

  const score = Math.round(run.score);
  const dailyReward = offer?.reward ?? 0;
  const previousBest = day === null ? 0 : dailyBest(before.daily, day);
  const daily: DailyRecord =
    day === null || offer === null
      ? before.daily
      : newDay
        ? { day, best: score, streak: offer.streak }
        : before.daily.day === day
          ? { ...before.daily, best: Math.max(before.daily.best, score) }
          : before.daily;

  const progress: Progress = {
    ...before,
    energy: before.energy + run.energy + missionPay + dailyReward,
    missions,
    levels,
    daily,
  };
  return {
    progress,
    report: {
      collected: run.energy,
      missionReward: missionPay,
      dailyReward,
      missions: missionViews(progress),
      daily:
        day === null ? null : { best: Math.max(previousBest, score), previousBest, streak: daily.streak },
    },
  };
}

/* ------------------------------------------------------------------ *
 * Looks
 * ------------------------------------------------------------------ */

export function ownsLook(progress: Progress, kind: LookKind, id: string): boolean {
  return (kind === 'theme' ? progress.themes : progress.streaks).includes(id);
}

/** Puts an owned look on. Anything else changes nothing. */
export function equipLook(progress: Progress, kind: LookKind, id: string): Progress {
  if (!ownsLook(progress, kind, id)) return progress;
  return kind === 'theme' ? { ...progress, theme: id } : { ...progress, streak: id };
}

/** Buys a look and puts it on. Returns null when it is owned, unknown or too dear. */
export function buyLook(progress: Progress, kind: LookKind, id: string): Progress | null {
  const item = (kind === 'theme' ? THEMES : STREAKS).find((look) => look.id === id);
  if (!item || ownsLook(progress, kind, id) || progress.energy < item.price) return null;
  const paid: Progress = { ...progress, energy: progress.energy - item.price };
  return kind === 'theme'
    ? { ...paid, themes: [...paid.themes, id], theme: id }
    : { ...paid, streaks: [...paid.streaks, id], streak: id };
}

/** The cheapest look still to be bought, for "energy to go" hints. */
export function nextUnlock(progress: Progress): { name: string; price: number } | null {
  const locked = [
    ...THEMES.filter((item) => !progress.themes.includes(item.id)),
    ...STREAKS.filter((item) => !progress.streaks.includes(item.id)),
  ].sort((a, b) => a.price - b.price);
  return locked[0] ? { name: locked[0].name, price: locked[0].price } : null;
}
