/**
 * TURBINE RUSH — what energy buys: tunnel colours and light streaks.
 *
 * Looks only. Nothing here changes how a run plays. A tunnel theme is four
 * palettes, one per difficulty phase, and each goes through the same contrast
 * rule as the originals (see Palettes.ts), so obstacles stay readable.
 */

import { PALETTES, type PaletteSpec } from './VisualConfig';

export interface ThemeSpec {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  /** Indexed by phase: INTRO, BUILD, INTENSE, OVERLOAD. */
  readonly palettes: readonly PaletteSpec[];
}

type Tones = readonly [
  depth: number, environment: number, primary: number, secondary: number,
  emissive: number, wall: number, light: number, haze: number,
];

function theme(id: string, name: string, price: number, phases: readonly Tones[]): ThemeSpec {
  return Object.freeze({
    id,
    name,
    price,
    palettes: Object.freeze(
      phases.map((tones, i) =>
        Object.freeze({
          id: `${id}-${i + 1}`,
          name: `${name} ${i + 1}`,
          depth: tones[0],
          environment: tones[1],
          obstaclePrimary: tones[2],
          obstacleSecondary: tones[3],
          emissive: tones[4],
          wall: tones[5],
          light: tones[6],
          haze: tones[7],
        }),
      ),
    ),
  });
}

export const THEMES: readonly ThemeSpec[] = Object.freeze([
  Object.freeze({ id: 'spectrum', name: 'Spectrum', price: 0, palettes: PALETTES }),
  theme('ember', 'Ember', 200, [
    [0x3a1a08, 0xff8a2a, 0x35d6e8, 0x1c8fb8, 0xb8f6ff, 0xa88a72, 0xffe0c4, 0x2a1206],
    [0x42120a, 0xff5a24, 0x52b8ff, 0x2b78d8, 0xcfe8ff, 0xa07a6a, 0xffd2b8, 0x2c0d07],
    [0x38081a, 0xff3464, 0xffd24a, 0xd89020, 0xfff0a8, 0x99707c, 0xffc8cc, 0x260612],
    [0x120804, 0xff6a10, 0xf4f4f8, 0xff9a50, 0xffffff, 0x6e6258, 0xffd2ac, 0x200c04],
  ]),
  theme('glacier', 'Glacier', 450, [
    [0x0a3040, 0x7fe6ff, 0xff8a3c, 0xd85a1a, 0xffd0a0, 0xa4bcc8, 0xe8faff, 0x0c2c3a],
    [0x10264a, 0x5aa8ff, 0xffb02e, 0xe07a10, 0xffe6a0, 0x92a8c8, 0xdceaff, 0x0c1e3a],
    [0x1c1c4c, 0x9a8cff, 0xff6a8a, 0xe04870, 0xffc4d0, 0x9690c0, 0xe4e0ff, 0x16163a],
    [0x08101c, 0xd8f0ff, 0xff4a3a, 0xd03020, 0xffb0a0, 0x70808e, 0xf0f8ff, 0x0a1420],
  ]),
  theme('neon', 'Neon', 800, [
    [0x1a0838, 0xff3ad0, 0x2ef2ff, 0x1aa8d8, 0xc8fcff, 0x7a5c9c, 0xffd0f4, 0x160730],
    [0x0a1048, 0x2e7bff, 0xff5ac8, 0xd030a0, 0xffc4ec, 0x5c6cac, 0xc8d8ff, 0x080c34],
    [0x2c0640, 0xb03aff, 0xffe84a, 0xe0a820, 0xfff8b8, 0x845a9e, 0xe8c8ff, 0x1e052c],
    [0x050510, 0x00f0ff, 0xff2e88, 0xc01868, 0xffa8d0, 0x545870, 0xc0f8ff, 0x0a0818],
  ]),
  theme('monolith', 'Monolith', 1300, [
    [0x0c0c10, 0xffc23c, 0xf2f2f4, 0xc8a050, 0xffe9a8, 0x54545c, 0xffe9c0, 0x101014],
    [0x14100a, 0xffa01e, 0x7ad7ff, 0x3a98d0, 0xd8f4ff, 0x58524a, 0xffdca8, 0x16110a],
    [0x100a12, 0xff6a3c, 0xffd84a, 0xd09020, 0xfff2b0, 0x565058, 0xffd0bc, 0x140c14],
    [0x080404, 0xff2a2a, 0xfff0d0, 0xd8a860, 0xffffff, 0x4c4646, 0xffc4b4, 0x180606],
  ]),
]);

export interface StreakSpec {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  /** The two colours mixed among the streaks; null takes the tunnel's own light. */
  readonly colours: readonly [number, number] | null;
  /** Colours run round the tunnel as a rainbow instead. */
  readonly rainbow: boolean;
  /** Multipliers on the plain streak. */
  readonly glow: number;
  readonly length: number;
  readonly width: number;
}

const streak = (
  id: string, name: string, price: number,
  colours: StreakSpec['colours'], glow: number, length: number, width: number, rainbow = false,
): StreakSpec => Object.freeze({ id, name, price, colours, glow, length, width, rainbow });

export const STREAKS: readonly StreakSpec[] = Object.freeze([
  streak('dust', 'Dust', 0, null, 1, 1, 1),
  streak('sparks', 'Sparks', 120, [0xff8a1e, 0xffd25a], 6, 0.8, 2.8),
  streak('comet', 'Comet', 300, [0x4ab8ff, 0xe8f8ff], 5, 3.4, 2.8),
  streak('plasma', 'Plasma', 600, [0xff2ec8, 0x2ee6ff], 7, 2.4, 3),
  streak('prism', 'Prism', 1000, [0xffffff, 0xffffff], 8, 3, 3.2, true),
]);

export type LookKind = 'theme' | 'streak';

export function themeById(id: string): ThemeSpec {
  return THEMES.find((item) => item.id === id) ?? THEMES[0]!;
}

export function streakById(id: string): StreakSpec {
  return STREAKS.find((item) => item.id === id) ?? STREAKS[0]!;
}
