/**
 * VOIDRUSH — the audio graph.
 *
 * [Design 14] If audio cannot start, gameplay continues. The engine begins in a
 * silent no-op state and only builds a real graph after the first user gesture;
 * if construction fails for any reason it stays silent for the rest of the
 * session and every call becomes a cheap no-op. Nothing in the game ever waits
 * on audio.
 *
 * Live voices are counted and capped, and each voice disconnects itself when it
 * ends, so the node graph does not grow across a long session.
 *
 * [PRD 29] Music: if the build shipped `public/soundtrack.mp3`, that track
 * fades in on the first user gesture. Otherwise, or if the file fails to load
 * or play, the synthesised themes play instead: a new one for every run, each
 * a calmer version of itself behind menus and results. Both follow the run's
 * speed and duck while paused.
 */

import type { PowerKind } from '../config/PowerConfig';
import { AUDIO, type SoundId } from '../config/AudioConfig';
import { SPEED } from '../config/GameConfig';
import { MUSIC, MUSIC_THEMES, pitchToHz } from '../config/MusicThemes';
import { clamp } from '../utils/MathUtils';
import { MusicSequencer } from './MusicSequencer';
import { MAX_VOICES, Voice, specFor } from './SoundBank';

type AudioContextConstructor = new () => AudioContext;

/** Set at build time by vite.config.ts when public/soundtrack.mp3 exists. */
const SOUNDTRACK_URL: string | null =
  typeof __VOIDRUSH_HAS_SOUNDTRACK__ !== 'undefined' && __VOIDRUSH_HAS_SOUNDTRACK__
    ? `${import.meta.env.BASE_URL}soundtrack.mp3`
    : null;

/** How far an external track speeds up at maximum forward speed. */
const TRACK_MAX_RATE_GAIN = 0.06;

function resolveAudioContext(): AudioContextConstructor | null {
  const scope = globalThis as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

export interface AudioVolumes {
  master: number;
  music: number;
  sfx: number;
}

export class AudioEngine {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private droneSources: OscillatorNode[] = [];
  private sequencer: MusicSequencer | null = null;
  /** Themes on their way out. */
  private readonly fading = new Set<MusicSequencer>();
  /** The first theme differs from visit to visit; after that they take turns. */
  private themeIndex = Math.floor(Math.random() * MUSIC_THEMES.length);
  /** The music's key, in the octave the energy bells ring in. */
  private bellRoot = 659;
  /** True once a run has played the current theme, so the next run moves on. */
  private themeHeard = false;
  private calm = true;
  private track: HTMLAudioElement | null = null;
  private trackNodes: AudioNode[] = [];
  private musicStarted = false;

  private readonly live = new Set<Voice>();
  private volumes: AudioVolumes = { master: 1, music: 0.8, sfx: 1 };
  private failed = false;
  private ducked = false;

  /** True when no real audio graph exists; every call is then a no-op. */
  get isSilent(): boolean {
    return this.context === null;
  }

  get liveVoiceCount(): number {
    return this.live.size;
  }

  /** Total nodes the engine is holding open. Asserted not to grow. */
  get nodeCount(): number {
    const fixed = this.context === null ? 0 : 4 + this.droneSources.length;
    let music = this.trackNodes.length;
    for (const sequencer of [this.sequencer, ...this.fading]) {
      if (sequencer) music += sequencer.liveVoiceCount + sequencer.fixedNodeCount;
    }
    return fixed + this.live.size + music;
  }

  get isMusicPlaying(): boolean {
    return this.sequencer?.isPlaying === true || this.track !== null;
  }

  /** The theme playing now, and its current tempo, for diagnostics. */
  get themeId(): string {
    return this.sequencer?.theme.id ?? 'none';
  }

  get musicBpm(): number {
    return this.sequencer?.bpm ?? 0;
  }

  /**
   * Builds the graph. Must be called from a user gesture; safe to call
   * repeatedly. Returns false if audio is unavailable, which is not an error.
   */
  unlock(): boolean {
    if (this.context) {
      void this.context.resume().catch(() => undefined);
      return true;
    }
    if (this.failed) return false;

    const Ctor = resolveAudioContext();
    if (!Ctor) {
      this.failed = true;
      return false;
    }

    try {
      const context = new Ctor();
      const master = context.createGain();
      const music = context.createGain();
      const sfx = context.createGain();
      master.connect(context.destination);
      music.connect(master);
      sfx.connect(master);

      this.context = context;
      this.masterGain = master;
      this.musicGain = music;
      this.sfxGain = sfx;
      this.applyVolumes();
      this.startDrone();
      void context.resume().catch(() => undefined);
      return true;
    } catch {
      // Blocked, unsupported, or out of resources: stay silent and carry on.
      this.failed = true;
      this.context = null;
      return false;
    }
  }

  setVolumes(volumes: AudioVolumes): void {
    this.volumes = {
      master: clamp(volumes.master, 0, 1),
      music: clamp(volumes.music, 0, 1),
      sfx: clamp(volumes.sfx, 0, 1),
    };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.masterGain || !this.musicGain || !this.sfxGain) return;
    this.masterGain.gain.value = this.volumes.master;
    this.musicGain.gain.value = this.volumes.music * (this.ducked ? AUDIO.PAUSE_DUCK : 1);
    this.sfxGain.gain.value = this.volumes.sfx;
  }

  /** A low ambient drone whose filter cutoff tracks forward speed. */
  private startDrone(): void {
    const context = this.context;
    if (!context || !this.musicGain) return;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = AUDIO.DRONE_CUTOFF_MIN;

    const gain = context.createGain();
    gain.gain.value = AUDIO.DRONE_GAIN;

    filter.connect(gain);
    gain.connect(this.musicGain);

    for (const detune of [-AUDIO.DRONE_DETUNE, 0, AUDIO.DRONE_DETUNE]) {
      const oscillator = context.createOscillator();
      oscillator.type = 'sawtooth';
      oscillator.frequency.value = AUDIO.DRONE_BASE_FREQ;
      oscillator.detune.value = detune;
      oscillator.connect(filter);
      oscillator.start();
      this.droneSources.push(oscillator);
    }
    this.droneFilter = filter;
  }

  private stopDrone(): void {
    for (const source of this.droneSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Already stopped.
      }
    }
    this.droneSources = [];
    this.droneFilter?.disconnect();
    this.droneFilter = null;
  }

  /**
   * [PRD 29] Starts the soundtrack. The graph only exists after `unlock`, so
   * this is a no-op until a user gesture has happened, and safe to call on
   * every gesture. Prefers the shipped track; falls back to the sequencer.
   */
  startMusic(): void {
    if (this.musicStarted || !this.context || !this.musicGain) return;
    this.musicStarted = true;
    if (SOUNDTRACK_URL !== null && this.startTrack(SOUNDTRACK_URL)) return;
    this.startSequencer();
  }

  /**
   * A run is starting: plays the next theme from its first beat, with the full
   * band. Like `startMusic`, a no-op until audio has been unlocked.
   */
  startRunMusic(): void {
    if (!this.context || !this.musicGain) return;
    this.calm = false;
    if (!this.musicStarted) {
      this.startMusic();
      this.themeHeard = true;
      return;
    }
    if (this.track) return;
    if (this.themeHeard) this.themeIndex = (this.themeIndex + 1) % MUSIC_THEMES.length;
    this.themeHeard = true;
    this.startSequencer();
  }

  /** The run is over, or the menu is up: the band drops to its quiet half. */
  setCalm(calm: boolean): void {
    this.calm = calm;
    this.sequencer?.setCalm(calm);
  }

  /** Starts the current theme, fading out whatever was playing. */
  private startSequencer(): void {
    if (!this.context || !this.musicGain) return;
    const previous = this.sequencer;
    this.sequencer = null;
    if (previous) {
      this.fading.add(previous);
      previous.fadeOut(MUSIC.THEME_FADE_SECONDS, () => this.fading.delete(previous));
    }
    try {
      const theme = MUSIC_THEMES[this.themeIndex]!;
      this.sequencer = new MusicSequencer(this.context, this.musicGain, theme, this.calm);
      this.sequencer.start();
      const root = pitchToHz(theme.chords[0]![0]);
      this.bellRoot = root;
      while (this.bellRoot < AUDIO.ENERGY_BELL_FROM) this.bellRoot *= 2;
      while (this.bellRoot >= AUDIO.ENERGY_BELL_FROM * 2) this.bellRoot /= 2;
      for (const source of this.droneSources) source.frequency.value = root;
    } catch {
      // Without music the game still plays.
      this.sequencer?.stop();
      this.sequencer = null;
    }
  }

  /** Streams the external track through the music bus, fading it in. */
  private startTrack(url: string): boolean {
    const context = this.context;
    if (!context || !this.musicGain || typeof Audio === 'undefined') return false;
    if (typeof context.createMediaElementSource !== 'function') return false;
    try {
      const element = new Audio(url);
      element.loop = true;
      element.preload = 'auto';
      const source = context.createMediaElementSource(element);
      const fade = context.createGain();
      fade.gain.setValueAtTime(0, context.currentTime);
      fade.gain.linearRampToValueAtTime(1, context.currentTime + MUSIC.TRACK_FADE_SECONDS);
      source.connect(fade);
      fade.connect(this.musicGain);

      // A missing, undecodable or blocked file hands over to the synth.
      const fallBack = (): void => {
        if (this.track !== element) return;
        this.stopTrack();
        this.startSequencer();
      };
      element.addEventListener('error', fallBack, { once: true });
      void element.play().catch(fallBack);

      this.track = element;
      this.trackNodes = [source, fade];
      // The drone belongs to the synth mix; under a produced track it is mud.
      this.stopDrone();
      return true;
    } catch {
      return false;
    }
  }

  private stopTrack(): void {
    if (this.track) {
      this.track.pause();
      this.track.removeAttribute('src');
      this.track.load();
      this.track = null;
    }
    for (const node of this.trackNodes) {
      try {
        node.disconnect();
      } catch {
        // Already detached.
      }
    }
    this.trackNodes = [];
  }

  /**
   * Music follows the run: the faster the ship, the faster the beat and the
   * bigger the band. `overdrive` carries on where speed tops out.
   */
  setSpeed(speed: number, overdrive = 0): void {
    const fraction = clamp((speed - SPEED.START) / (SPEED.MAX - SPEED.START), 0, 1);
    this.sequencer?.setIntensity(fraction, overdrive);
    if (this.track) this.track.playbackRate = 1 + TRACK_MAX_RATE_GAIN * fraction;
    if (!this.droneFilter) return;
    const target =
      AUDIO.DRONE_CUTOFF_MIN + (AUDIO.DRONE_CUTOFF_MAX - AUDIO.DRONE_CUTOFF_MIN) * fraction;
    this.droneFilter.frequency.value = target;
  }

  /** [PRD 5 / Design] Audio dims while the game is paused. */
  setDucked(ducked: boolean): void {
    this.ducked = ducked;
    this.applyVolumes();
  }

  /**
   * A caught energy cell: pulled in, landing `lands` seconds from now with a
   * thump and a bell in the music's key. `charge` is its place in the climb
   * towards a surge, from 1.
   */
  playEnergy(charge: number, core: boolean, surge: boolean, lands: number): void {
    const steps = AUDIO.ENERGY_STEPS;
    const step = steps[Math.min(charge, steps.length) - 1] ?? 0;
    const bell = this.bellRoot * 2 ** (step / 12);
    this.play('ENERGY_PULL', core || surge ? 0.8 : 1);
    this.play('ENERGY_HIT', core || surge ? 0.8 : 1, lands);
    if (surge) {
      // The whole climb again, quickly, over a rising sweep.
      this.play('ENERGY_SURGE', this.bellRoot / 4, lands);
      steps.forEach((semitones, i) => {
        const at = lands + i * 0.06;
        this.play('ENERGY_BELL', this.bellRoot * 2 ** (semitones / 12), at);
        this.play('ENERGY_SHINE', this.bellRoot * 2 ** (1 + semitones / 12), at);
      });
      return;
    }
    this.play('ENERGY_BELL', bell, lands);
    this.play('ENERGY_SHINE', bell * 2, lands + 0.045);
    if (core) {
      // A fifth and an octave on top make it the bigger prize.
      this.play('ENERGY_BELL', bell * 1.5, lands + 0.06);
      this.play('ENERGY_SHINE', bell * 4, lands + 0.12);
    }
  }

  /** A power-up, pulled in like energy, then its own three notes. */
  playPower(kind: PowerKind, lands: number): void {
    this.play('ENERGY_PULL', 0.7);
    this.play('ENERGY_HIT', 0.7, lands);
    this.play(kind === 'SLOW' ? 'SLOW_DOWN' : 'POWER_UP', 1, lands);
    AUDIO.POWER_NOTES[kind].forEach((semitones, i) => {
      const note = this.bellRoot * 2 ** (semitones / 12);
      this.play('ENERGY_BELL', note, lands + i * 0.09);
      this.play('ENERGY_SHINE', note * 2, lands + i * 0.09);
    });
  }

  /** The shield takes a crash: a deep blow, and glass going everywhere. */
  playSmash(broke: boolean): void {
    this.play('SHIELD_BREAK', broke ? 1 : 1.3);
    AUDIO.GLASS_NOTES.forEach((pitch, i) => this.play('SHIELD_GLASS', pitch, 0.02 + i * 0.045));
  }

  /** `pitch` scales the sound's frequencies. */
  play(id: SoundId, pitch = 1, delay = 0): void {
    const context = this.context;
    if (!context || !this.sfxGain) return;
    // Drop the oldest voice rather than letting the graph grow without limit.
    if (this.live.size >= MAX_VOICES) {
      const oldest = this.live.values().next().value;
      if (oldest) oldest.dispose();
    }
    try {
      const voice = new Voice(context, specFor(id, pitch), this.sfxGain, 1, delay);
      voice.onRetire = (): void => {
        this.live.delete(voice);
      };
      this.live.add(voice);
    } catch {
      // A failed voice must never interrupt gameplay.
    }
  }

  /** Stops every live sound effect, for a restart or a return to the menu. */
  stopAll(): void {
    for (const voice of [...this.live]) voice.dispose();
    this.live.clear();
  }

  dispose(): void {
    this.stopAll();
    this.sequencer?.stop();
    this.sequencer = null;
    for (const sequencer of this.fading) sequencer.stop();
    this.fading.clear();
    this.stopTrack();
    this.stopDrone();
    this.sfxGain?.disconnect();
    this.musicGain?.disconnect();
    this.masterGain?.disconnect();
    this.sfxGain = null;
    this.musicGain = null;
    this.masterGain = null;
    if (this.context) {
      void this.context.close().catch(() => undefined);
      this.context = null;
    }
  }
}
