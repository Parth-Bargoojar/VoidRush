/**
 * VOIDRUSH — the soundtrack's instruments.
 *
 * Drums and the reverb are computed once into short buffers, so a drum hit
 * costs two audio nodes. Everything pitched is a `Tone`: a few oscillators
 * through a moving filter, which disconnects itself when it ends.
 */

import type { MusicTheme } from '../config/MusicThemes';

export interface DrumKit {
  readonly kick: AudioBuffer;
  readonly snare: AudioBuffer;
  readonly hat: AudioBuffer;
  readonly openHat: AudioBuffer;
  readonly crash: AudioBuffer;
}

/** Repeatable white noise in [-1, 1). */
function noiseSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x80000000 - 1;
  };
}

function render(
  context: BaseAudioContext,
  seconds: number,
  sample: (t: number, index: number) => number,
): AudioBuffer {
  const rate = context.sampleRate;
  const frames = Math.max(1, Math.floor(rate * seconds));
  const buffer = context.createBuffer(1, frames, rate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i += 1) {
    // The last few milliseconds fade out, so no sample ends on a click.
    data[i] = sample(i / rate, i) * Math.min(1, (frames - i) / (rate * 0.005));
  }
  return buffer;
}

function kick(context: BaseAudioContext, spec: MusicTheme['sound']['kick']): AudioBuffer {
  const [from, to, seconds, drive] = spec;
  const noise = noiseSource(11);
  const normal = Math.tanh(drive);
  const sweep = 0.028;
  return render(context, seconds, (t) => {
    // Integral of a pitch falling exponentially from `from` to `to`.
    const phase = to * t + (from - to) * sweep * (1 - Math.exp(-t / sweep));
    const body = Math.sin(Math.PI * 2 * phase) * Math.exp(-t / (seconds * 0.38));
    const click = noise() * Math.exp(-t / 0.0025) * 0.35;
    return Math.tanh((body + click) * drive) / normal;
  });
}

function snare(context: BaseAudioContext, clap: number): AudioBuffer {
  const noise = noiseSource(23);
  let low = 0;
  return render(context, 0.26, (t) => {
    const n = noise();
    low += (n - low) * 0.18;
    const crisp = n - low;
    const shell = Math.sin(Math.PI * 2 * (185 * t + 1.1 * (1 - Math.exp(-t / 0.02)))) * Math.exp(-t / 0.045);
    const plain = shell * 0.75 + crisp * 0.6 * Math.exp(-t / 0.065);
    // A clap is a few quick bursts, then the room.
    const burst = t < 0.033 ? Math.exp(-(t % 0.011) / 0.004) : Math.exp(-(t - 0.033) / 0.055);
    return plain * (1 - clap) + crisp * 0.85 * burst * clap;
  });
}

function hat(context: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const noise = noiseSource(37);
  let previous = 0;
  let smooth = 0;
  return render(context, seconds, (t) => {
    // Clashing square waves give the ring; differencing removes the body.
    let metal = 0;
    for (const f of [3170, 4210, 5430, 6790]) metal += (f * t) % 1 < 0.5 ? 0.12 : -0.12;
    const n = noise() * 0.6 + metal;
    const high = n - previous;
    previous = n;
    smooth += (high - smooth) * 0.75;
    return smooth * 0.6 * Math.exp(-t / decay);
  });
}

interface SharedSounds {
  readonly hat: AudioBuffer;
  readonly openHat: AudioBuffer;
  readonly crash: AudioBuffer;
  readonly room: AudioBuffer;
  readonly kits: Map<string, DrumKit>;
}

const shared = new WeakMap<BaseAudioContext, SharedSounds>();

function sharedSounds(context: BaseAudioContext): SharedSounds {
  let sounds = shared.get(context);
  if (!sounds) {
    sounds = {
      hat: hat(context, 0.07, 0.016),
      openHat: hat(context, 0.28, 0.085),
      crash: hat(context, 1.4, 0.42),
      room: room(context),
      kits: new Map(),
    };
    shared.set(context, sounds);
  }
  return sounds;
}

/** A theme's drums. Built once per audio context, then reused. */
export function drumKit(context: BaseAudioContext, theme: MusicTheme): DrumKit {
  const sounds = sharedSounds(context);
  let kit = sounds.kits.get(theme.id);
  if (!kit) {
    kit = {
      kick: kick(context, theme.sound.kick),
      snare: snare(context, theme.sound.clap),
      hat: sounds.hat,
      openHat: sounds.openHat,
      crash: sounds.crash,
    };
    sounds.kits.set(theme.id, kit);
  }
  return kit;
}

/** Impulse response of a long steel tube: dark, decaying stereo noise. */
function room(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate;
  const frames = Math.floor(rate * 1.5);
  const buffer = context.createBuffer(2, frames, rate);
  for (let channel = 0; channel < 2; channel += 1) {
    const noise = noiseSource(101 + channel * 57);
    const data = buffer.getChannelData(channel);
    let low = 0;
    for (let i = 0; i < frames; i += 1) {
      const t = i / rate;
      low += (noise() - low) * (0.5 - 0.28 * (t / 1.5));
      data[i] = low * Math.exp(-t / 0.32) * Math.min(1, t / 0.008);
    }
  }
  return buffer;
}

export function roomImpulse(context: BaseAudioContext): AudioBuffer {
  return sharedSounds(context).room;
}

/** A gentle saturation curve for a wave shaper. */
export function saturationCurve(drive: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(1025);
  const normal = Math.tanh(drive);
  for (let i = 0; i < curve.length; i += 1) {
    curve[i] = Math.tanh((i / 512 - 1) * drive) / normal;
  }
  return curve;
}

/** Something sounding or booked, which tells its owner when it has ended. */
export interface Sounding {
  dispose(): void;
}

/** One hit of a drum. */
export class Hit implements Sounding {
  private readonly source: AudioBufferSourceNode;
  private readonly gain: GainNode;
  private done = false;

  constructor(
    context: BaseAudioContext,
    buffer: AudioBuffer,
    destination: AudioNode,
    when: number,
    level: number,
    private readonly onEnd: (self: Sounding) => void,
  ) {
    this.source = context.createBufferSource();
    this.source.buffer = buffer;
    this.gain = context.createGain();
    this.gain.gain.value = level;
    this.source.connect(this.gain);
    this.gain.connect(destination);
    this.source.onended = (): void => this.dispose();
    this.source.start(when);
  }

  dispose(): void {
    if (this.done) return;
    this.done = true;
    this.source.disconnect();
    this.gain.disconnect();
    this.onEnd(this);
  }
}

export interface ToneSpec {
  readonly wave: OscillatorType;
  /** One oscillator per frequency and detune pair. */
  readonly frequencies: readonly number[];
  /** Detune of each unison copy, in cents. */
  readonly detune: readonly number[];
  readonly level: number;
  readonly attack: number;
  /** Time the note is held, then how long it takes to die away. */
  readonly hold: number;
  readonly release: number;
  /** Level the note settles to while held, as a fraction of its peak. */
  readonly sustain: number;
  /** Filter cutoff at the start of the note, and where it settles. */
  readonly cutoff: readonly [from: number, to: number];
  /** Seconds the filter takes to get most of the way there. */
  readonly sweep: number;
  readonly q: number;
}

/** One pitched note or chord. */
export class Tone implements Sounding {
  private readonly nodes: AudioNode[] = [];
  private done = false;

  constructor(
    context: BaseAudioContext,
    spec: ToneSpec,
    destination: AudioNode,
    when: number,
    private readonly onEnd: (self: Sounding) => void,
  ) {
    const releaseAt = when + Math.max(spec.hold, spec.attack);
    const end = releaseAt + spec.release;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = spec.q;
    filter.frequency.setValueAtTime(spec.cutoff[0], when);
    filter.frequency.setTargetAtTime(spec.cutoff[1], when, spec.sweep / 3);

    const gain = context.createGain();
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(spec.level, when + spec.attack);
    gain.gain.linearRampToValueAtTime(spec.level * spec.sustain, releaseAt + 1e-4);
    gain.gain.linearRampToValueAtTime(0, end);
    filter.connect(gain);
    gain.connect(destination);
    this.nodes.push(filter, gain);

    let last: OscillatorNode | null = null;
    for (const frequency of spec.frequencies) {
      for (const detune of spec.detune) {
        const oscillator = context.createOscillator();
        oscillator.type = spec.wave;
        oscillator.frequency.value = frequency;
        oscillator.detune.value = detune;
        oscillator.connect(filter);
        oscillator.start(when);
        oscillator.stop(end + 0.01);
        this.nodes.push(oscillator);
        last = oscillator;
      }
    }
    if (last) last.onended = (): void => this.dispose();
  }

  dispose(): void {
    if (this.done) return;
    this.done = true;
    for (const node of this.nodes) node.disconnect();
    this.nodes.length = 0;
    this.onEnd(this);
  }
}
