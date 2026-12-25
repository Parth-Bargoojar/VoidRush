/**
 * TURBINE RUSH — the calendar of the missions and the daily challenge.
 *
 * Days follow the player's own clock: new missions and a new course appear at
 * their midnight, and the same date is the same course wherever it is flown.
 */

import { seedFromString } from '../utils/Random';

/** `YYYY-MM-DD` in local time. */
export function dayKey(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isDayKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/** Whole days from one key to another. Date-only strings parse as UTC, so no clock change counts. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** Whole minutes until the player's next midnight, never less than one. */
export function minutesLeft(now: Date): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(1, Math.ceil((midnight.getTime() - now.getTime()) / 60_000));
}

export function dailySeed(day: string): number {
  // Zero is not a usable seed.
  return seedFromString(`turbine-rush-daily-${day}`) || 1;
}
