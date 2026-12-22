/**
 * VOIDRUSH — the soundtrack's compositions.
 *
 * Four original themes, written as data and played by `MusicSequencer`. Each is
 * an eight-bar loop of sixteenth notes with its own key, tempo range, groove,
 * bassline and melody. A run plays one theme; the next run plays the next.
 *
 * Notation:
 *  - Drum rows are one bar of sixteen steps: 'x' hits, 'o' is a soft hit.
 *  - Bass rows name a note of the bar's chord: 0 root, 1 root an octave up,
 *    2 fifth, 3 third an octave up, '.' rest. Being relative to the chord, a
 *    bassline cannot clash with the harmony above it.
 *  - Arpeggio rows index the chord's three tones; 3-5 repeat them an octave up.
 *  - Melody bars list notes as 'pitch:length', filling sixteen steps in order.
 *    '-' in place of a pitch is a rest.
 */

import { frozen } from './frozen';

export const STEPS_PER_BAR = 16;
export const BARS_PER_LOOP = 8;

export interface MusicTheme {
  readonly id: string;
  readonly name: string;
  /** Tempo at starting speed and at maximum speed, in beats per minute. */
  readonly bpm: readonly [number, number];
  /** Every pitch class the theme may use. */
  readonly scale: readonly string[];
  /** One chord per bar: bass root, then three tones for pads and arpeggios. */
  readonly chords: ReadonlyArray<readonly [string, string, string, string]>;
  readonly kick: string;
  readonly snare: string;
  readonly hats: string;
  readonly bass: string;
  /** Steps on which the bass digs in harder. */
  readonly accents: string;
  readonly arp: string;
  readonly lead: ReadonlyArray<string>;
  /** Overall level, set so that all four measure equally loud. */
  readonly level: number;
  readonly sound: {
    /** Kick drum: start and end pitch in Hz, length in seconds, saturation. */
    readonly kick: readonly [from: number, to: number, seconds: number, drive: number];
    /** 0 is a plain snare, 1 a hand clap. */
    readonly clap: number;
    readonly bassWave: OscillatorType;
    /** Bass filter: closed and open cutoff in Hz, and resonance. */
    readonly bassFilter: readonly [closed: number, open: number, q: number];
    /** Bass note length, in steps. */
    readonly bassLength: number;
    readonly bassDrive: number;
    readonly bassGain: number;
    readonly arpWave: OscillatorType;
    readonly arpGain: number;
    readonly leadWave: OscillatorType;
    readonly leadGain: number;
    readonly padGain: number;
    /** How far each kick pushes the other instruments down, 0-1. */
    readonly pump: number;
  };
}

/** Blue: wide-open synthwave with a galloping bass. D minor. */
const STEEL_HORIZON: MusicTheme = {
  id: 'steel-horizon',
  name: 'STEEL HORIZON',
  bpm: [116, 164],
  scale: ['D', 'E', 'F', 'G', 'A', 'A#', 'C', 'C#'],
  chords: [
    ['D2', 'D4', 'F4', 'A4'],
    ['A#1', 'D4', 'F4', 'A#4'],
    ['F1', 'C4', 'F4', 'A4'],
    ['C2', 'C4', 'E4', 'G4'],
    ['D2', 'D4', 'F4', 'A4'],
    ['A#1', 'D4', 'F4', 'A#4'],
    ['G1', 'D4', 'G4', 'A#4'],
    ['A1', 'C#4', 'E4', 'A4'],
  ],
  kick: 'x...x...x...x...',
  snare: '....x.......x...',
  hats: '..x...x...x...x.',
  bass: '0.00.00.0.00.01.',
  accents: 'x..x..x.x..x..x.',
  arp: '0123210123432123',
  lead: [
    'A4:6 D5:6 E5:4',
    'F5:8 E5:4 D5:4',
    'C5:6 A4:6 C5:4',
    'G4:8 C5:4 E5:4',
    'F5:6 E5:6 D5:4',
    'F5:6 G5:6 A5:4',
    'A#5:6 A5:6 G5:4',
    'A5:8 E5:4 C#5:4',
  ],
  level: 0.54,
  sound: {
    kick: [170, 46, 0.3, 1.6],
    clap: 0.35,
    bassWave: 'sawtooth',
    bassFilter: [260, 1500, 3],
    bassLength: 1.1,
    bassDrive: 1.4,
    bassGain: 0.186,
    arpWave: 'square',
    arpGain: 0.119,
    leadWave: 'sawtooth',
    leadGain: 0.221,
    padGain: 0.065,
    pump: 0.45,
  },
};

/** Cyan: a broken beat under long, growling bass notes. E minor. */
const VOID_BREAKER: MusicTheme = {
  id: 'void-breaker',
  name: 'VOID BREAKER',
  bpm: [128, 178],
  scale: ['E', 'F#', 'G', 'A', 'B', 'C', 'D'],
  chords: [
    ['E1', 'E4', 'G4', 'B4'],
    ['E1', 'E4', 'G4', 'B4'],
    ['C2', 'E4', 'G4', 'C5'],
    ['D2', 'D4', 'F#4', 'A4'],
    ['E1', 'E4', 'G4', 'B4'],
    ['G1', 'D4', 'G4', 'B4'],
    ['A1', 'E4', 'A4', 'C5'],
    ['B1', 'D4', 'F#4', 'B4'],
  ],
  kick: 'x.....x...x.....',
  snare: '....x..o.o..x...',
  hats: 'x.x.x.x.x.x.x.x.',
  bass: '0.....0...0..1..',
  accents: 'x.........x.....',
  arp: '0.2.4.2.0.2.5.3.',
  lead: [
    'B4:3 E5:3 G5:6 F#5:4',
    'E5:6 B4:6 D5:4',
    'E5:3 G5:3 C6:6 B5:4',
    'A5:8 F#5:4 D5:4',
    'G5:3 F#5:3 E5:6 B4:4',
    'D5:6 G5:6 B5:4',
    'C6:6 B5:6 A5:4',
    'F#5:8 B5:4 D5:4',
  ],
  level: 0.52,
  sound: {
    kick: [200, 50, 0.24, 2],
    clap: 0,
    bassWave: 'sawtooth',
    bassFilter: [220, 1100, 5],
    bassLength: 4,
    bassDrive: 2.4,
    bassGain: 0.161,
    arpWave: 'triangle',
    arpGain: 0.255,
    leadWave: 'square',
    leadGain: 0.153,
    padGain: 0.058,
    pump: 0.35,
  },
};

/** Magenta: bright trance with an off-beat bass and heavy pumping. F# minor. */
const NEON_CATHEDRAL: MusicTheme = {
  id: 'neon-cathedral',
  name: 'NEON CATHEDRAL',
  bpm: [122, 170],
  scale: ['F#', 'G#', 'A', 'B', 'C#', 'D', 'E', 'F'],
  chords: [
    ['F#1', 'C#4', 'F#4', 'A4'],
    ['D2', 'D4', 'F#4', 'A4'],
    ['A1', 'C#4', 'E4', 'A4'],
    ['E2', 'B3', 'E4', 'G#4'],
    ['F#1', 'C#4', 'F#4', 'A4'],
    ['D2', 'D4', 'F#4', 'A4'],
    ['B1', 'D4', 'F#4', 'B4'],
    ['C#2', 'C#4', 'F4', 'G#4'],
  ],
  kick: 'x...x...x...x...',
  snare: '....x.......x...',
  hats: '..x...x...x...x.',
  bass: '..01..01..01..02',
  accents: '..x...x...x...x.',
  arp: '0241352402413542',
  lead: [
    'C#5:4 F#5:4 A5:6 G#5:2',
    'F#5:8 E5:4 D5:4',
    'E5:4 A5:4 C#6:6 B5:2',
    'B5:8 G#5:4 E5:4',
    'A5:4 G#5:4 F#5:6 E5:2',
    'F#5:6 A5:6 D6:4',
    'D6:8 C#6:4 B5:4',
    'C#6:8 G#5:4 F5:4',
  ],
  level: 0.575,
  sound: {
    kick: [180, 48, 0.28, 1.4],
    clap: 0.8,
    bassWave: 'sawtooth',
    bassFilter: [300, 1700, 2],
    bassLength: 0.95,
    bassDrive: 1.2,
    bassGain: 0.198,
    arpWave: 'sawtooth',
    arpGain: 0.119,
    leadWave: 'sawtooth',
    leadGain: 0.204,
    padGain: 0.091,
    pump: 0.7,
  },
};

/** Red: hard techno with a squelching acid line. C Phrygian. */
const REDLINE: MusicTheme = {
  id: 'redline',
  name: 'REDLINE',
  bpm: [126, 180],
  scale: ['C', 'C#', 'D#', 'F', 'G', 'G#', 'A#'],
  chords: [
    ['C2', 'C4', 'D#4', 'G4'],
    ['C2', 'C4', 'D#4', 'G4'],
    ['C#2', 'C#4', 'F4', 'G#4'],
    ['C2', 'C4', 'D#4', 'G4'],
    ['C2', 'C4', 'D#4', 'G4'],
    ['D#2', 'D#4', 'G4', 'A#4'],
    ['C#2', 'C#4', 'F4', 'G#4'],
    ['A#1', 'C#4', 'F4', 'A#4'],
  ],
  kick: 'x...x...x...x...',
  snare: '....x.......x..o',
  hats: 'o.x.o.x.o.x.o.xo',
  bass: '0.010.3001.02.10',
  accents: 'x..x..x..x..x...',
  arp: '0..3..0..4..3.5.',
  lead: [
    'C5:3 C5:3 D#5:4 G5:6',
    'F5:3 D#5:3 C5:10',
    'G#5:3 F5:3 C#5:4 F5:6',
    'G5:3 D#5:3 C5:10',
    'C5:3 C5:3 D#5:4 G5:6',
    'A#5:3 G5:3 D#5:4 G5:6',
    'G#5:6 F5:6 C#5:4',
    'F5:6 C#5:4 A#4:6',
  ],
  level: 0.505,
  sound: {
    kick: [210, 44, 0.34, 3.2],
    clap: 0.6,
    bassWave: 'sawtooth',
    bassFilter: [280, 2600, 11],
    bassLength: 0.9,
    bassDrive: 2.8,
    bassGain: 0.124,
    arpWave: 'square',
    arpGain: 0.136,
    leadWave: 'square',
    leadGain: 0.153,
    padGain: 0.058,
    pump: 0.5,
  },
};

/** In the order the game's stages use the colours each was written for. */
export const MUSIC_THEMES: ReadonlyArray<MusicTheme> = Object.freeze([
  STEEL_HORIZON,
  VOID_BREAKER,
  NEON_CATHEDRAL,
  REDLINE,
]);

/** How the band plays, whatever the theme. */
export const MUSIC = frozen({
  /** How far ahead notes are booked on the audio clock, and how often. */
  LOOKAHEAD_SECONDS: 0.2,
  SCHEDULER_INTERVAL_MS: 25,
  /** Ceiling on notes sounding or booked at once. */
  MAX_VOICES: 56,

  /*
   * Fractions of the way from starting to maximum speed at which each layer
   * joins. The run gains about 0.0083 a second, so the whole band is in by 90 s.
   */
  HATS_FROM: 0.04,
  SNARE_FROM: 0.08,
  LEAD_FROM: 0.14,
  DRIVE_FROM: 0.42,
  PEAK_FROM: 0.72,

  /** Extra tempo past maximum speed, as overdrive builds towards 1. */
  OVERDRIVE_TEMPO: 0.08,

  /** Seconds one theme takes to give way to the next. */
  THEME_FADE_SECONDS: 0.35,
  /** Low-pass on the whole band: in play, and behind menus and results. */
  OPEN_CUTOFF: 18000,
  CALM_CUTOFF: 1800,
  /** Seconds for an external soundtrack file to fade in. */
  TRACK_FADE_SECONDS: 2.5,
});

const PITCH_CLASSES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Frequency in Hz of a pitch such as 'F#4'. A4 is 440. */
export function pitchToHz(pitch: string): number {
  const match = /^([A-G]#?)(\d)$/.exec(pitch);
  const index = match ? PITCH_CLASSES.indexOf(match[1]!) : -1;
  if (!match || index < 0) throw new Error(`Unknown pitch "${pitch}"`);
  const semitones = index - 9 + (Number(match[2]) - 4) * 12;
  return 440 * 2 ** (semitones / 12);
}

export interface MelodyNote {
  /** Step within the bar on which the note starts. */
  readonly step: number;
  readonly length: number;
  readonly pitch: string;
}

/** Reads one bar of melody notation. */
export function parseMelodyBar(bar: string): MelodyNote[] {
  const notes: MelodyNote[] = [];
  let step = 0;
  for (const token of bar.split(' ')) {
    const [pitch, length] = token.split(':') as [string, string];
    if (pitch !== '-') notes.push({ step, length: Number(length), pitch });
    step += Number(length);
  }
  return notes;
}
