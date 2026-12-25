/**
 * The turbine emblem's geometry, centred on 0,0. Shared by the logo
 * (Wordmark.tsx) and the app icons (scripts/generate-icons.ts), so the two can
 * never drift apart.
 */

const OUTER = 196;
const WIDTH = 50;
const SEGMENTS = 8;
const SEAM = 11;

export const HOOP = {
  OUTER,
  WIDTH,
  /** Radius of the stroke's centre line. */
  RADIUS: OUTER - WIDTH / 2,
} as const;

export const HUB = { OUTER: 40, INNER: 17 } as const;

/** Tilted off the vertical, so the fan reads as turning even when still. */
export const BLADE_ANGLES = [22, 142, 262] as const;

/** One blade, pointing up: narrow at the hub, swept to a broad, raked tip. */
export const BLADE = 'M-15 -26L-33 -118L-14 -136L40 -128L17 -26Z';

/** Splits the hoop into lamps. Segments, not seams, face the compass points. */
export function hoopDashes(radius: number = HOOP.RADIUS, seam: number = SEAM): {
  array: string;
  offset: number;
} {
  const segment = (2 * Math.PI * radius) / SEGMENTS;
  return {
    array: `${(segment - seam).toFixed(2)} ${seam}`,
    offset: Number(((segment - seam) / 2).toFixed(2)),
  };
}
