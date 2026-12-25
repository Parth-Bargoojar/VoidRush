/**
 * VOIDRUSH — audio configuration.
 *
 * All audio is synthesised at runtime with the Web Audio API. There are no
 * audio files: the project ships zero external assets so it runs offline from
 * static files.
 */

import { frozen } from './frozen';

export type SoundId =
  | 'UI_HOVER'
  | 'UI_CLICK'
  | 'GAME_START'
  | 'OBSTACLE_PASS'
  | 'NEAR_MISS'
  | 'COMBO_UP'
  | 'COLLISION'
  | 'ENERGY_PULL'
  | 'ENERGY_HIT'
  | 'ENERGY_BELL'
  | 'ENERGY_SHINE'
  | 'ENERGY_SURGE'
  | 'POWER_UP'
  | 'POWER_END'
  | 'SLOW_DOWN'
  | 'SLOW_END'
  | 'SHIELD_BREAK'
  | 'SHIELD_GLASS'
  | 'REWARD'
  | 'GAME_OVER';

export interface SoundSpec {
  /** Oscillator type for the tone body. */
  readonly wave: OscillatorType;
  /** Start frequency in Hz. */
  readonly freq: number;
  /** Frequency the tone glides to across its lifetime. */
  readonly freqTo: number;
  /** Peak gain before the volume settings are applied. */
  readonly gain: number;
  /** Attack and total duration, in seconds. */
  readonly attack: number;
  readonly duration: number;
  /** Optional noise burst mixed in, 0 disables it. */
  readonly noise: number;
  /** Low-pass cutoff applied to the voice. */
  readonly cutoff: number;
}

export const SOUNDS: Readonly<Record<SoundId, SoundSpec>> = Object.freeze({
  UI_HOVER: Object.freeze({
    wave: 'sine', freq: 620, freqTo: 660, gain: 0.06,
    attack: 0.004, duration: 0.07, noise: 0, cutoff: 4000,
  }),
  UI_CLICK: Object.freeze({
    wave: 'square', freq: 340, freqTo: 200, gain: 0.11,
    attack: 0.003, duration: 0.1, noise: 0.05, cutoff: 3200,
  }),
  GAME_START: Object.freeze({
    wave: 'sawtooth', freq: 180, freqTo: 720, gain: 0.16,
    attack: 0.02, duration: 0.5, noise: 0, cutoff: 6000,
  }),
  OBSTACLE_PASS: Object.freeze({
    wave: 'triangle', freq: 520, freqTo: 780, gain: 0.09,
    attack: 0.003, duration: 0.11, noise: 0, cutoff: 5200,
  }),
  NEAR_MISS: Object.freeze({
    wave: 'sine', freq: 1180, freqTo: 1560, gain: 0.13,
    attack: 0.002, duration: 0.16, noise: 0.12, cutoff: 8000,
  }),
  COMBO_UP: Object.freeze({
    wave: 'square', freq: 660, freqTo: 1320, gain: 0.1,
    attack: 0.004, duration: 0.22, noise: 0, cutoff: 6000,
  }),
  /*
   * A caught energy cell is several of these at once: it is sucked in, lands
   * with a thump, and rings. The bells have no pitch of their own here; the
   * engine tunes them to the music's key.
   */
  ENERGY_PULL: Object.freeze({
    wave: 'sine', freq: 180, freqTo: 1250, gain: 0.1,
    attack: 0.06, duration: 0.14, noise: 0.5, cutoff: 5200,
  }),
  ENERGY_HIT: Object.freeze({
    wave: 'sine', freq: 210, freqTo: 58, gain: 0.3,
    attack: 0.002, duration: 0.2, noise: 0.14, cutoff: 1700,
  }),
  ENERGY_BELL: Object.freeze({
    wave: 'triangle', freq: 1, freqTo: 1, gain: 0.2,
    attack: 0.002, duration: 0.5, noise: 0, cutoff: 7000,
  }),
  ENERGY_SHINE: Object.freeze({
    wave: 'sine', freq: 1, freqTo: 1, gain: 0.085,
    attack: 0.002, duration: 0.7, noise: 0, cutoff: 12000,
  }),
  ENERGY_SURGE: Object.freeze({
    wave: 'sawtooth', freq: 1, freqTo: 4, gain: 0.1,
    attack: 0.12, duration: 0.8, noise: 0.5, cutoff: 2600,
  }),
  POWER_UP: Object.freeze({
    wave: 'sawtooth', freq: 160, freqTo: 900, gain: 0.12,
    attack: 0.03, duration: 0.45, noise: 0.25, cutoff: 3200,
  }),
  POWER_END: Object.freeze({
    wave: 'triangle', freq: 560, freqTo: 280, gain: 0.12,
    attack: 0.004, duration: 0.24, noise: 0, cutoff: 4000,
  }),
  /* The world winding down, and back up. */
  SLOW_DOWN: Object.freeze({
    wave: 'sawtooth', freq: 620, freqTo: 48, gain: 0.2,
    attack: 0.02, duration: 1, noise: 0.2, cutoff: 1500,
  }),
  SLOW_END: Object.freeze({
    wave: 'sawtooth', freq: 70, freqTo: 480, gain: 0.14,
    attack: 0.16, duration: 0.5, noise: 0.2, cutoff: 1800,
  }),
  SHIELD_BREAK: Object.freeze({
    wave: 'square', freq: 190, freqTo: 36, gain: 0.34,
    attack: 0.002, duration: 0.75, noise: 0.9, cutoff: 3800,
  }),
  SHIELD_GLASS: Object.freeze({
    wave: 'triangle', freq: 1, freqTo: 0.8, gain: 0.09,
    attack: 0.001, duration: 0.34, noise: 0.5, cutoff: 12000,
  }),
  REWARD: Object.freeze({
    wave: 'triangle', freq: 523, freqTo: 1568, gain: 0.16,
    attack: 0.006, duration: 0.42, noise: 0, cutoff: 8000,
  }),
  COLLISION: Object.freeze({
    wave: 'sawtooth', freq: 140, freqTo: 40, gain: 0.34,
    attack: 0.002, duration: 0.7, noise: 0.85, cutoff: 1400,
  }),
  GAME_OVER: Object.freeze({
    wave: 'sine', freq: 320, freqTo: 90, gain: 0.2,
    attack: 0.02, duration: 0.9, noise: 0, cutoff: 2200,
  }),
});

export const AUDIO = frozen({
  /**
   * The bell climbs one step with each cell towards a surge. These are the
   * semitones that sit in every key the music uses, major or minor.
   */
  ENERGY_STEPS: [0, 2, 5, 7, 12],
  /** The octave the bells play in: from this pitch up to twice it. */
  ENERGY_BELL_FROM: 520,
  /** Three notes for each power-up, in semitones above the music's key. */
  POWER_NOTES: Object.freeze({
    SHIELD: Object.freeze([0, 7, 12]),
    MAGNET: Object.freeze([7, 12, 19]),
    SLOW: Object.freeze([12, 7, 0]),
  }),
  /** Splinters of a breaking shield: pitch in Hz. */
  GLASS_NOTES: [3100, 2300, 3900, 2700, 1900],
  /** Engine hum under the music, tuned to its key. Its filter opens with speed. */
  DRONE_BASE_FREQ: 55,
  DRONE_DETUNE: 7,
  DRONE_GAIN: 0.05,
  DRONE_CUTOFF_MIN: 240,
  DRONE_CUTOFF_MAX: 700,
  DRONE_CUTOFF_TAU: 0.6,
  /** Gain applied to the music bus while paused. */
  PAUSE_DUCK: 0.25,
  DUCK_SECONDS: 0.15,
  /** Hard ceiling on simultaneously live voices, so nodes cannot accumulate. */
  MAX_VOICES: 24,
});
