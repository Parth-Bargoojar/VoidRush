/**
 * Readability is checked numerically, not by eye: obstacle geometry must clear
 * the contrast threshold against the tunnel behind it in every palette.
 */

import { describe, expect, it } from 'vitest';
import { PALETTES, TIER_PALETTE, VISUAL } from '../src/config/VisualConfig';
import { THEMES } from '../src/config/Looks';
import {
  RESOLVED_PALETTES,
  THEME_PALETTES,
  blendPalettes,
  paletteForTier,
} from '../src/rendering/Palettes';
import {
  brightenForContrast,
  contrastRatio,
  hexToCss,
  lerpColor,
  relativeLuminance,
} from '../src/utils/Color';

describe('colour maths', () => {
  it('computes known WCAG luminances', () => {
    expect(relativeLuminance(0x000000)).toBeCloseTo(0, 6);
    expect(relativeLuminance(0xffffff)).toBeCloseTo(1, 6);
    expect(contrastRatio(0x000000, 0xffffff)).toBeCloseTo(21, 1);
    expect(contrastRatio(0x123456, 0x123456)).toBeCloseTo(1, 6);
  });

  it('formats CSS hex strings', () => {
    expect(hexToCss(0x080a0f)).toBe('#080a0f');
    expect(hexToCss(0xffffff)).toBe('#ffffff');
  });

  it('interpolates between colours', () => {
    expect(lerpColor(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(lerpColor(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(lerpColor(0x000000, 0xffffff, 0.5)).toBe(0x808080);
  });

  it('lifts a foreground whose own luminance caps the ratio', () => {
    // A mid blue cannot reach 4.5:1 against black, let alone anything lighter:
    // darkening the background could never fix this pairing.
    expect(contrastRatio(0x3155e7, 0x000000)).toBeLessThan(4.5);
    const lifted = brightenForContrast(0x3155e7, 0x000000, 4.5);
    expect(contrastRatio(lifted, 0x000000)).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves a foreground alone when it already clears the bar', () => {
    expect(brightenForContrast(0xffffff, 0x000000, 4.5)).toBe(0xffffff);
  });
});

/** Every palette a player can meet: the originals and the unlockable themes. */
const ALL_PALETTES = [...THEME_PALETTES.values()].flat();

describe('resolved palettes', () => {
  it('has four phases for every tunnel theme, each its own', () => {
    expect(ALL_PALETTES.length).toBe(THEMES.length * 4);
    expect(new Set(ALL_PALETTES.map((palette) => palette.id)).size).toBe(ALL_PALETTES.length);
    expect(paletteForTier('BUILD', 'ember').id).toBe('ember-2');
    expect(paletteForTier('BUILD', 'no-such-theme').id).toBe('B');
  });

  it('provides one resolved palette per design palette', () => {
    expect(RESOLVED_PALETTES.length).toBe(PALETTES.length);
    expect(RESOLVED_PALETTES.length).toBe(4);
  });

  it('clears the obstacle contrast threshold in every palette', () => {
    for (const palette of ALL_PALETTES) {
      const primary = contrastRatio(palette.obstaclePrimary, palette.tunnelBase);
      const secondary = contrastRatio(palette.obstacleSecondary, palette.tunnelBase);
      const accent = contrastRatio(palette.obstacleAccent, palette.tunnelBase);
      expect(primary, `${palette.name} primary`).toBeGreaterThanOrEqual(
        VISUAL.MIN_OBSTACLE_CONTRAST,
      );
      expect(secondary, `${palette.name} secondary`).toBeGreaterThanOrEqual(
        VISUAL.MIN_OBSTACLE_CONTRAST,
      );
      expect(accent, `${palette.name} accent`).toBeGreaterThanOrEqual(
        VISUAL.MIN_OBSTACLE_CONTRAST,
      );
    }
  });

  it('lights the tunnel with pale lamps, so obstacles keep their own colour', () => {
    for (const palette of ALL_PALETTES) {
      // Haze must stay darker than anything the player has to see against it.
      expect(contrastRatio(palette.obstaclePrimary, palette.haze)).toBeGreaterThanOrEqual(
        VISUAL.MIN_OBSTACLE_CONTRAST,
      );
      expect(contrastRatio(palette.obstacleAccent, palette.haze)).toBeGreaterThanOrEqual(
        VISUAL.MIN_OBSTACLE_CONTRAST,
      );
      // A strongly tinted lamp would turn a complementary paint grey.
      const channels = [16, 8, 0].map((shift) => (palette.light >> shift) & 0xff);
      expect(Math.min(...channels), `${palette.name} light`).toBeGreaterThan(0xa0);
    }
  });

  it('keeps the background no brighter than the tunnel', () => {
    for (const palette of ALL_PALETTES) {
      expect(relativeLuminance(palette.background)).toBeLessThanOrEqual(
        relativeLuminance(palette.tunnelBase) + 1e-9,
      );
    }
  });

  it('maps each difficulty phase onto a distinct palette', () => {
    const ids = new Set(
      (['INTRO', 'BUILD', 'INTENSE', 'OVERLOAD'] as const).map((tier) => paletteForTier(tier).id),
    );
    expect(ids.size).toBe(4);
    expect(paletteForTier('INTRO').id).toBe('A');
    expect(TIER_PALETTE.OVERLOAD).toBe(3);
  });

  it('blends palettes without losing readability at the endpoints', () => {
    const from = RESOLVED_PALETTES[0]!;
    const to = RESOLVED_PALETTES[1]!;
    expect(blendPalettes(from, to, 0)).toBe(from);
    expect(blendPalettes(from, to, 1)).toBe(to);
    const middle = blendPalettes(from, to, 0.5);
    expect(middle.tunnelBase).not.toBe(from.tunnelBase);
    expect(middle.tunnelBase).not.toBe(to.tunnelBase);
  });

  it('reports the contrast it actually measured', () => {
    for (const palette of RESOLVED_PALETTES) {
      expect(palette.measuredContrast).toBeCloseTo(
        contrastRatio(palette.obstaclePrimary, palette.tunnelBase),
        6,
      );
    }
  });
});
