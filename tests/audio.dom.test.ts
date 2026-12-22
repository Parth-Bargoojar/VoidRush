/**
 * @vitest-environment jsdom
 *
 * The audio graph must fail soft when audio is unavailable, and must not grow
 * across a long session.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { AUDIO } from '../src/config/AudioConfig';
import {
  BARS_PER_LOOP,
  MUSIC,
  MUSIC_THEMES,
  STEPS_PER_BAR,
  parseMelodyBar,
  pitchToHz,
} from '../src/config/MusicThemes';
import { SPEED } from '../src/config/GameConfig';
import { AudioEngine } from '../src/audio/AudioEngine';
import { MusicSequencer } from '../src/audio/MusicSequencer';

/* ------------------------------------------------------------------ *
 * A minimal Web Audio stand-in. jsdom implements none of it, so the node
 * accounting is exercised against this rather than a real context.
 * ------------------------------------------------------------------ */

/** Raw count of fake nodes that have been created and not disconnected. */
let liveNodes = 0;
const getLiveNodes = (): number => liveNodes;

class FakeParam {
  value = 0;
  setValueAtTime(): this {
    return this;
  }
  linearRampToValueAtTime(): this {
    return this;
  }
  exponentialRampToValueAtTime(): this {
    return this;
  }
  setTargetAtTime(): this {
    return this;
  }
}

class FakeNode {
  connected = 0;
  constructor() {
    liveNodes += 1;
  }
  connect(): void {
    this.connected += 1;
  }
  disconnect(): void {
    liveNodes -= 1;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
}

class FakeDelay extends FakeNode {
  delayTime = new FakeParam();
}

/** Start times of every drum hit booked, for checking tempo. */
let hitTimes: number[] = [];

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  onended: (() => void) | null = null;
  start(): void {
    /* scheduled */
  }
  stop(): void {
    // Fire the end callback synchronously so retirement is observable.
    queueMicrotask(() => this.onended?.());
  }
}

class FakeBufferSource extends FakeNode {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  start(when = 0): void {
    hitTimes.push(when);
    queueMicrotask(() => this.onended?.());
  }
  stop(): void {
    /* scheduled */
  }
}

class FakeAudioContext {
  currentTime = 0;
  sampleRate = 8000;
  destination = new FakeNode();
  state = 'running';
  createGain(): FakeGain {
    return new FakeGain();
  }
  createBiquadFilter(): FakeFilter {
    return new FakeFilter();
  }
  createDynamicsCompressor(): FakeCompressor {
    return new FakeCompressor();
  }
  createDelay(): FakeDelay {
    return new FakeDelay();
  }
  createWaveShaper(): FakeNode {
    return new FakeNode();
  }
  createConvolver(): FakeNode {
    return new FakeNode();
  }
  createChannelMerger(): FakeNode {
    return new FakeNode();
  }
  createOscillator(): FakeOscillator {
    return new FakeOscillator();
  }
  createBufferSource(): FakeBufferSource {
    return new FakeBufferSource();
  }
  createBuffer(_channels: number, frames: number): AudioBuffer {
    const data = new Float32Array(frames);
    return { getChannelData: () => data } as unknown as AudioBuffer;
  }
  resume(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

type Ctor = new () => AudioContext;
const scope = globalThis as { AudioContext?: Ctor; webkitAudioContext?: Ctor };

function installFakeAudio(): void {
  liveNodes = 0;
  hitTimes = [];
  scope.AudioContext = FakeAudioContext as unknown as Ctor;
}

function removeAudio(): void {
  delete scope.AudioContext;
  delete scope.webkitAudioContext;
}

afterEach(() => removeAudio());

describe('audio failure handling', () => {
  it('stays silent and keeps working when there is no AudioContext', () => {
    removeAudio();
    const engine = new AudioEngine();
    expect(engine.unlock()).toBe(false);
    expect(engine.isSilent).toBe(true);

    // Every call is a no-op rather than an error.
    expect(() => {
      engine.play('COLLISION');
      engine.setSpeed(90);
      engine.setDucked(true);
      engine.setVolumes({ master: 1, music: 1, sfx: 1 });
      engine.stopAll();
      engine.dispose();
    }).not.toThrow();
    expect(engine.liveVoiceCount).toBe(0);
  });

  it('stays silent when constructing the context throws', () => {
    scope.AudioContext = class {
      constructor() {
        throw new Error('audio blocked by policy');
      }
    } as unknown as Ctor;

    const engine = new AudioEngine();
    expect(engine.unlock()).toBe(false);
    expect(engine.isSilent).toBe(true);
    expect(() => engine.play('UI_CLICK')).not.toThrow();
    engine.dispose();
  });

  it('does not retry construction after a failure', () => {
    let attempts = 0;
    scope.AudioContext = class {
      constructor() {
        attempts += 1;
        throw new Error('nope');
      }
    } as unknown as Ctor;

    const engine = new AudioEngine();
    engine.unlock();
    engine.unlock();
    engine.unlock();
    expect(attempts).toBe(1);
    engine.dispose();
  });
});

describe('audio graph lifetime', () => {
  it('builds a graph once unlocked', () => {
    installFakeAudio();
    const engine = new AudioEngine();
    expect(engine.unlock()).toBe(true);
    expect(engine.isSilent).toBe(false);
    engine.dispose();
  });

  it('does not grow the node count across 500 events', async () => {
    installFakeAudio();
    const engine = new AudioEngine();
    engine.unlock();

    const ids = ['OBSTACLE_PASS', 'NEAR_MISS', 'COMBO_UP', 'UI_CLICK'] as const;
    for (let i = 0; i < 500; i += 1) {
      engine.play(ids[i % ids.length]!);
      // Let retirement callbacks run, as they would between frames.
      if (i % 16 === 0) await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Voices are capped and each disconnects itself, so nothing accumulates.
    expect(engine.liveVoiceCount).toBeLessThanOrEqual(AUDIO.MAX_VOICES);
    expect(engine.nodeCount).toBeLessThanOrEqual(AUDIO.MAX_VOICES + 8);
    // The raw graph is bounded too: each voice owns at most five nodes, plus
    // the fixed buses and drone. 500 events must not leave 500 nodes behind.
    expect(getLiveNodes()).toBeLessThan(AUDIO.MAX_VOICES * 5 + 16);
    engine.dispose();
  });

  it('releases every node on dispose', async () => {
    installFakeAudio();
    const engine = new AudioEngine();
    engine.unlock();
    for (let i = 0; i < 40; i += 1) engine.play('OBSTACLE_PASS');
    engine.dispose();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engine.liveVoiceCount).toBe(0);
  });

  it('clamps volumes into range', () => {
    installFakeAudio();
    const engine = new AudioEngine();
    engine.unlock();
    expect(() => engine.setVolumes({ master: 99, music: -4, sfx: Number.NaN })).not.toThrow();
    engine.dispose();
  });

  it('tracks speed without error at the extremes', () => {
    installFakeAudio();
    const engine = new AudioEngine();
    engine.unlock();
    expect(() => {
      engine.setSpeed(0);
      engine.setSpeed(1000);
      engine.setSpeed(-50);
    }).not.toThrow();
    engine.dispose();
  });
});

/** Upper bound on one theme's permanent mixer and effects. */
const MIXER_NODES = 20;

describe('soundtrack', () => {
  it('does nothing before a user gesture has unlocked audio', () => {
    installFakeAudio();
    const engine = new AudioEngine();
    engine.startMusic();
    expect(engine.isMusicPlaying).toBe(false);
    engine.dispose();
  });

  it('stays silent, without error, when audio is blocked', () => {
    removeAudio();
    const engine = new AudioEngine();
    engine.unlock();
    expect(() => engine.startMusic()).not.toThrow();
    expect(engine.isMusicPlaying).toBe(false);
    engine.dispose();
  });

  it('plays the synthesised themes when no soundtrack file shipped, bounded and self-cleaning', async () => {
    installFakeAudio();
    const engine = new AudioEngine();
    engine.unlock();
    engine.startMusic();
    engine.startMusic();
    expect(engine.isMusicPlaying).toBe(true);

    // Let the scheduler run across many ticks at full speed.
    engine.setSpeed(1000);
    for (let i = 0; i < 12; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, MUSIC.SCHEDULER_INTERVAL_MS));
    }
    expect(engine.nodeCount).toBeLessThanOrEqual(
      4 + 3 + MIXER_NODES + MUSIC.MAX_VOICES + AUDIO.MAX_VOICES,
    );

    engine.dispose();
    expect(engine.isMusicPlaying).toBe(false);
  });
});

describe('theme rotation', () => {
  const start = (): AudioEngine => {
    installFakeAudio();
    const engine = new AudioEngine();
    engine.unlock();
    return engine;
  };

  it('plays every theme once before any repeats, a new one for each run', () => {
    const engine = start();
    const heard: string[] = [];
    for (let run = 0; run < MUSIC_THEMES.length * 2; run += 1) {
      engine.startRunMusic();
      heard.push(engine.themeId);
    }
    expect(new Set(heard.slice(0, MUSIC_THEMES.length)).size).toBe(MUSIC_THEMES.length);
    expect(heard.slice(MUSIC_THEMES.length)).toEqual(heard.slice(0, MUSIC_THEMES.length));
    engine.dispose();
  });

  it('carries the menu theme into the first run', () => {
    const engine = start();
    engine.startMusic();
    const menu = engine.themeId;
    engine.startRunMusic();
    expect(engine.themeId).toBe(menu);
    engine.startRunMusic();
    expect(engine.themeId).not.toBe(menu);
    engine.dispose();
  });

  it('keeps the theme through menus, and is idempotent there', () => {
    const engine = start();
    engine.startRunMusic();
    const theme = engine.themeId;
    engine.setCalm(true);
    engine.startMusic();
    engine.startMusic();
    expect(engine.themeId).toBe(theme);
    engine.dispose();
  });

  it('releases the old theme after its fade, however fast the restarts', async () => {
    const engine = start();
    for (let run = 0; run < 12; run += 1) engine.startRunMusic();
    await new Promise((resolve) => setTimeout(resolve, MUSIC.THEME_FADE_SECONDS * 1000 + 150));
    expect(engine.nodeCount).toBeLessThanOrEqual(4 + 3 + MIXER_NODES + MUSIC.MAX_VOICES);
    engine.dispose();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engine.nodeCount).toBe(0);
  });

  it('speeds up all the way from the start to top speed, and past it', () => {
    const engine = start();
    engine.startRunMusic();
    let last = 0;
    for (let speed = SPEED.START; speed <= SPEED.MAX; speed += 10) {
      engine.setSpeed(speed);
      expect(engine.musicBpm).toBeGreaterThan(last);
      last = engine.musicBpm;
    }
    engine.setSpeed(SPEED.MAX, 1);
    expect(engine.musicBpm).toBeGreaterThan(last);
    // Menus and results play at the resting tempo.
    engine.setCalm(true);
    expect(engine.musicBpm).toBeLessThan(last);
    engine.dispose();
  });
});

describe('sequencer', () => {
  /** Plays a theme for some seconds of audio time and returns its hit times. */
  function play(index: number, intensity: number, seconds: number, calm = false): number[] {
    installFakeAudio();
    const context = new FakeAudioContext();
    const sequencer = new MusicSequencer(
      context as unknown as BaseAudioContext,
      context.destination as unknown as AudioNode,
      MUSIC_THEMES[index]!,
      calm,
    );
    sequencer.setIntensity(intensity);
    sequencer.start();
    // Notes only retire between ticks here, so give the cap room each time.
    for (let t = 0; t < seconds; t += 0.025) {
      context.currentTime = t;
      sequencer.schedule();
      expect(sequencer.liveVoiceCount).toBeLessThanOrEqual(MUSIC.MAX_VOICES);
    }
    sequencer.stop();
    return hitTimes;
  }

  it('starts with the kick alone, on the beat, at the theme\u2019s tempo', () => {
    const times = play(0, 0, 2);
    const beat = 60 / MUSIC_THEMES[0]!.bpm[0];
    expect(times.length).toBeGreaterThan(3);
    times.forEach((time, i) => expect(time).toBeCloseTo(times[0]! + i * beat, 6));
  });

  it('adds percussion with speed, and drops it behind menus', () => {
    for (let i = 0; i < MUSIC_THEMES.length; i += 1) {
      const slow = play(i, 0, 1.5).length;
      const fast = play(i, 1, 1.5).length;
      expect(fast).toBeGreaterThan(slow * 2);
      expect(play(i, 1, 1.5, true)).toHaveLength(0);
    }
  });

  it('carries on without a burst after the clock jumps ahead', () => {
    installFakeAudio();
    const context = new FakeAudioContext();
    const sequencer = new MusicSequencer(
      context as unknown as BaseAudioContext,
      context.destination as unknown as AudioNode,
      MUSIC_THEMES[0]!,
    );
    sequencer.start();
    hitTimes = [];
    context.currentTime = 60;
    sequencer.schedule();
    expect(hitTimes.length).toBeLessThanOrEqual(2);
    for (const time of hitTimes) expect(time).toBeGreaterThanOrEqual(60);
    sequencer.stop();
  });
});

describe('compositions', () => {
  it('has four distinct themes that all get faster', () => {
    expect(MUSIC_THEMES).toHaveLength(4);
    expect(new Set(MUSIC_THEMES.map((t) => t.id)).size).toBe(4);
    expect(new Set(MUSIC_THEMES.map((t) => t.chords[0]![0].slice(0, -1))).size).toBe(4);
    for (const { bpm } of MUSIC_THEMES) expect(bpm[1]).toBeGreaterThan(bpm[0] * 1.3);
  });

  it.each(MUSIC_THEMES.map((theme) => [theme.name, theme] as const))(
    '%s is well formed and stays in key',
    (_name, theme) => {
      expect(theme.chords).toHaveLength(BARS_PER_LOOP);
      expect(theme.lead).toHaveLength(BARS_PER_LOOP);
      for (const row of [theme.kick, theme.snare, theme.hats, theme.bass, theme.accents, theme.arp]) {
        expect(row).toHaveLength(STEPS_PER_BAR);
      }
      expect(theme.bass).toMatch(/^[0-3.]+$/);
      expect(theme.arp).toMatch(/^[0-5.]+$/);

      const inKey = (pitch: string): void => {
        expect(theme.scale).toContain(pitch.slice(0, -1));
        expect(pitchToHz(pitch)).toBeGreaterThan(30);
      };
      for (const chord of theme.chords) chord.forEach(inKey);
      for (const bar of theme.lead) {
        parseMelodyBar(bar).forEach((note) => inKey(note.pitch));
        const steps = bar.split(' ').reduce((sum, token) => sum + Number(token.split(':')[1]), 0);
        expect(steps).toBe(STEPS_PER_BAR);
      }
    },
  );

  it('tunes to concert pitch and rejects nonsense', () => {
    expect(pitchToHz('A4')).toBe(440);
    expect(pitchToHz('C4')).toBeCloseTo(261.626, 2);
    expect(() => pitchToHz('H2')).toThrow();
  });
});
