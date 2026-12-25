/**
 * The title's letters as outlines, so no font is needed. Shared by the logo
 * (Wordmark.tsx) and the store covers (scripts/store-art.ts).
 */

/** Each letter's outline on a 100-unit-high grid, and where it starts. */
export type Letters = ReadonlyArray<readonly [x: number, path: string]>;

const R =
  'M0 0H62L86 22V46L70 62L90 100H62L45 67H24V100H0ZM24 21V47H54L62 40V28L54 21Z';
const U = 'M0 0H24V68L34 78H54L64 68V0H88V76L64 100H24L0 76Z';

export const TURBINE: Letters = [
  [0, 'M0 0H80V22H52V100H28V22H0Z'],
  [94, U],
  [198, R],
  [302, 'M0 0H64L84 19V37L74 49L88 62V80L68 100H0ZM24 21V40H54L61 34V27L54 21ZM24 60V79H57L64 73V66L57 60Z'],
  [406, 'M0 0H24V100H0Z'],
  [446, 'M0 0H27L64 59V0H88V100H61L24 41V100H0Z'],
  [550, 'M0 0H76V22H24V39H68V61H24V78H76V100H0Z'],
];

export const RUSH: Letters = [
  [0, R],
  [104, U],
  [206, 'M20 0H82V22H30L24 28V34L30 40H64L84 58V80L64 100H2V78H54L60 72V66L54 60H20L0 42V20Z'],
  [306, 'M0 0H24V39H64V0H88V100H64V61H24V100H0Z'],
];
