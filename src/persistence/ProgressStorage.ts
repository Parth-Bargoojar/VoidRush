/**
 * TURBINE RUSH — progress persistence, under `voidrush-progress`.
 *
 * The key keeps the game's old name with the others, so nobody loses anything.
 * Every field is checked on the way in: unknown looks and missions are dropped,
 * and anything damaged falls back without taking the rest with it.
 */

import { STREAKS, THEMES } from '../config/Looks';
import { MISSIONS, PROGRESS, type MissionKind } from '../config/ProgressConfig';
import { isDayKey } from '../progress/Daily';
import {
  createProgress,
  missionTarget,
  type MissionSlot,
  type Progress,
} from '../progress/Progress';
import { parseJson, readBoolean, readEnum, readNumber, readRaw, writeRaw } from './Storage';

export const PROGRESS_KEY = 'voidrush-progress';

/** Far beyond anything a player can earn, and still an exact integer. */
const MAX_COUNT = 1e9;

function count(source: unknown, key: string): number {
  return Math.floor(Math.min(MAX_COUNT, Math.max(0, readNumber(source, key, 0))));
}

function field(source: unknown, key: string): unknown {
  return typeof source === 'object' && source !== null
    ? (source as Record<string, unknown>)[key]
    : undefined;
}

/** Known ids in the stored list, always with the free first one. */
function owned(value: unknown, all: ReadonlyArray<{ id: string }>): string[] {
  const list: unknown[] = Array.isArray(value) ? value : [];
  return all.filter((item, i) => i === 0 || list.includes(item.id)).map((item) => item.id);
}

const KINDS: readonly MissionKind[] = MISSIONS.map((mission) => mission.kind);

export function normaliseProgress(input: unknown): Progress {
  const base = createProgress();
  const themes = owned(field(input, 'themes'), THEMES);
  const streaks = owned(field(input, 'streaks'), STREAKS);

  const levels: Partial<Record<MissionKind, number>> = {};
  for (const kind of KINDS) {
    const level = count(field(input, 'levels'), kind);
    if (level > 0) levels[kind] = level;
  }

  const missions: MissionSlot[] = [];
  const stored = field(input, 'missions');
  for (const slot of Array.isArray(stored) ? (stored as unknown[]) : []) {
    const kind = field(slot, 'kind') as MissionKind;
    if (!KINDS.includes(kind) || missions.some((other) => other.kind === kind)) continue;
    if (missions.length >= PROGRESS.ACTIVE_MISSIONS) break;
    const level = count(slot, 'level');
    missions.push({
      kind,
      level,
      progress: Math.min(count(slot, 'progress'), missionTarget({ kind, level })),
      done: readBoolean(slot, 'done', false),
    });
  }

  const daily = field(input, 'daily');
  const day = field(daily, 'day');

  const missionDay = field(input, 'missionDay');

  return {
    energy: count(input, 'energy'),
    themes,
    streaks,
    theme: readEnum(input, 'theme', themes, base.theme),
    streak: readEnum(input, 'streak', streaks, base.streak),
    missions,
    // Without a day (a save from before missions were daily), new ones are dealt.
    missionDay: isDayKey(missionDay) ? missionDay : null,
    levels,
    next: count(input, 'next') % MISSIONS.length,
    daily: isDayKey(day)
      ? { day, best: count(daily, 'best'), streak: Math.max(1, count(daily, 'streak')) }
      : base.daily,
  };
}

export function loadProgress(): Progress {
  return normaliseProgress(parseJson(readRaw(PROGRESS_KEY)));
}

export function saveProgress(progress: Progress): boolean {
  return writeRaw(PROGRESS_KEY, JSON.stringify(progress));
}
