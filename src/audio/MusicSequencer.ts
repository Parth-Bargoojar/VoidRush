/**
 * VOIDRUSH — plays one theme of the soundtrack.
 *
 * [PRD 29] Electronic music whose tempo and intensity follow the run. A
 * lookahead scheduler wakes every few milliseconds and books every note that
 * falls inside the next slice of the audio clock, so timing is sample-exact
 * even while the main thread is busy drawing.
 *
 * The faster the ship, the faster the beat, the brighter the sound and the
 * bigger the band: drums, bass, pads and arpeggio from the start, then hats,
 * snare, melody, and finally double-time percussion and harmonies. New layers
 * wait for a bar line, so the arrangement always changes on the beat.
 *
 * Behind menus and the results screen the band drops to pads and arpeggio.
 */

import {
  BARS_PER_LOOP,
  MUSIC,
  STEPS_PER_BAR,
  parseMelodyBar,
  pitchToHz,
  type MusicTheme,
} from '../config/MusicThemes';
import { clamp, lerp } from '../utils/MathUtils';
import {
  Hit,
  Tone,
  drumKit,
  roomImpulse,
  saturationCurve,
  type DrumKit,
  type Sounding,
  type ToneSpec,
} from './Instruments';

interface LeadNote {
  readonly hz: number;
  readonly length: number;
}

const DRUM_LEVEL = Object.freeze({ KICK: 0.4, SNARE: 0.4, HAT: 0.5, OPEN_HAT: 0.34, CRASH: 0.3 });

export class MusicSequencer {
  readonly theme: MusicTheme;
  private readonly context: BaseAudioContext;
  private readonly kit: DrumKit;
  private readonly live = new Set<Sounding>();
  private readonly retire = (sounding: Sounding): void => {
    this.live.delete(sounding);
  };

  /** Everything permanently wired up, for teardown. */
  private readonly graph: AudioNode[] = [];
  private readonly output: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly drums: GainNode;
  /** Bass and chords pass through these, which each kick pushes down. */
  private readonly bassBus: GainNode;
  /** Where bass notes enter: a saturator feeding the bass bus. */
  private readonly bassIn: AudioNode;
  private readonly chordBus: GainNode;
  private readonly leadBus: GainNode;
  private readonly echoes: DelayNode[] = [];

  private readonly chordHz: number[][];
  private readonly bassHz: number[];
  /** Melody by step across the whole loop. */
  private readonly lead = new Map<number, LeadNote>();

  private timer: ReturnType<typeof setInterval> | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private nextStepTime = 0;
  /** Steps since the theme began. */
  private step = 0;
  /** Forward speed as a fraction of the way from start to maximum, 0-1. */
  private intensity = 0;
  private overdrive = 0;
  private calm: boolean;
  /** Intensity and mood as of the current bar; they pick which layers play. */
  private barIntensity = 0;
  private barCalm = false;
  private leadPlaying = false;

  constructor(
    context: BaseAudioContext,
    destination: AudioNode,
    theme: MusicTheme,
    calm = false,
  ) {
    this.context = context;
    this.theme = theme;
    this.calm = calm;
    this.kit = drumKit(context, theme);

    this.chordHz = theme.chords.map((chord) => chord.slice(1).map(pitchToHz));
    this.bassHz = theme.chords.map((chord) => pitchToHz(chord[0]));
    theme.lead.forEach((bar, index) => {
      for (const note of parseMelodyBar(bar)) {
        this.lead.set(index * STEPS_PER_BAR + note.step, {
          hz: pitchToHz(note.pitch),
          length: note.length,
        });
      }
    });

    // Mix: buses -> tone filter -> compressor -> output fader.
    const track = <T extends AudioNode>(node: T): T => {
      this.graph.push(node);
      return node;
    };
    this.output = track(context.createGain());
    this.output.gain.value = theme.level;
    this.output.connect(destination);
    const glue = track(context.createDynamicsCompressor());
    glue.threshold.value = -16;
    glue.knee.value = 10;
    glue.ratio.value = 4;
    glue.attack.value = 0.006;
    glue.release.value = 0.16;
    glue.connect(this.output);
    this.tone = track(context.createBiquadFilter());
    this.tone.type = 'lowpass';
    this.tone.frequency.value = calm ? MUSIC.CALM_CUTOFF : MUSIC.OPEN_CUTOFF;
    this.tone.connect(glue);

    const bus = (): GainNode => {
      const node = track(context.createGain());
      node.connect(this.tone);
      return node;
    };
    this.drums = bus();
    this.chordBus = bus();
    this.leadBus = bus();
    const drive = track(context.createWaveShaper());
    drive.curve = saturationCurve(theme.sound.bassDrive);
    this.bassBus = track(context.createGain());
    drive.connect(this.bassBus);
    this.bassBus.connect(this.tone);
    this.bassIn = drive;

    // Echoes that bounce left and right a dotted eighth apart, and a room.
    const send = track(context.createGain());
    send.gain.value = 0.32;
    const left = track(context.createDelay(1));
    const right = track(context.createDelay(1));
    const feedback = track(context.createGain());
    feedback.gain.value = 0.38;
    const merger = track(context.createChannelMerger(2));
    send.connect(left);
    left.connect(right);
    right.connect(feedback);
    feedback.connect(left);
    left.connect(merger, 0, 0);
    right.connect(merger, 0, 1);
    merger.connect(this.tone);
    this.echoes.push(left, right);
    const reverb = track(context.createConvolver());
    reverb.buffer = roomImpulse(context);
    const wet = track(context.createGain());
    wet.gain.value = 0.3;
    reverb.connect(wet);
    wet.connect(this.tone);
    for (const source of [this.chordBus, this.leadBus]) {
      source.connect(send);
      source.connect(reverb);
    }
    this.setEchoTime(0);
  }

  get isPlaying(): boolean {
    return this.timer !== null;
  }

  get liveVoiceCount(): number {
    return this.live.size;
  }

  /** Permanent nodes: the mixer and effects. */
  get fixedNodeCount(): number {
    return this.graph.length;
  }

  /** Tempo right now, in beats per minute. */
  get bpm(): number {
    if (this.calm) return this.theme.bpm[0];
    return (
      lerp(this.theme.bpm[0], this.theme.bpm[1], this.intensity) *
      (1 + MUSIC.OVERDRIVE_TEMPO * this.overdrive)
    );
  }

  start(): void {
    if (this.timer !== null) return;
    this.step = 0;
    // A short lead-in so the first beat is never clipped.
    this.nextStepTime = this.context.currentTime + 0.05;
    this.timer = setInterval(() => this.schedule(), MUSIC.SCHEDULER_INTERVAL_MS);
    this.schedule();
  }

  /** Stops at once and releases every node. */
  stop(): void {
    this.halt();
    if (this.fadeTimer !== null) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    for (const sounding of [...this.live]) sounding.dispose();
    this.live.clear();
    for (const node of this.graph) node.disconnect();
    this.graph.length = 0;
  }

  private halt(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Books nothing more, fades out, then releases everything. */
  fadeOut(seconds: number, onDone: () => void): void {
    this.halt();
    const now = this.context.currentTime;
    this.output.gain.setValueAtTime(this.theme.level, now);
    this.output.gain.linearRampToValueAtTime(0, now + seconds);
    this.fadeTimer = setTimeout(
      () => {
        this.stop();
        onDone();
      },
      seconds * 1000 + 60,
    );
  }

  /**
   * `intensity` is 0 at starting speed and 1 at maximum. `overdrive` keeps
   * rising after that, and with it the tempo.
   */
  setIntensity(intensity: number, overdrive = 0): void {
    this.intensity = clamp(intensity, 0, 1);
    this.overdrive = clamp(overdrive, 0, 1);
  }

  /** Drops to pads and arpeggio, muffled, behind menus and results. */
  setCalm(calm: boolean): void {
    if (calm === this.calm) return;
    this.calm = calm;
    this.tone.frequency.setTargetAtTime(
      calm ? MUSIC.CALM_CUTOFF : MUSIC.OPEN_CUTOFF,
      this.context.currentTime,
      0.12,
    );
  }

  private get stepSeconds(): number {
    return 60 / this.bpm / 4;
  }

  private setEchoTime(glide: number): void {
    const time = Math.min(0.9, this.stepSeconds * 3);
    for (const delay of this.echoes) {
      if (glide > 0) delay.delayTime.setTargetAtTime(time, this.context.currentTime, glide);
      else delay.delayTime.value = time;
    }
  }

  /** Books every step that starts inside the lookahead window. */
  schedule(): void {
    // Timers in a hidden tab fire about once a second, too slowly to keep time.
    if (typeof document !== 'undefined' && document.hidden) return;
    const now = this.context.currentTime;
    // After a stall, carry on from here rather than firing a burst of notes.
    if (this.nextStepTime < now) this.nextStepTime = now + 0.03;
    while (this.nextStepTime < now + MUSIC.LOOKAHEAD_SECONDS) {
      this.playStep(this.step, this.nextStepTime);
      this.nextStepTime += this.stepSeconds;
      this.step += 1;
    }
  }

  private playStep(step: number, when: number): void {
    const inBar = step % STEPS_PER_BAR;
    const bar = Math.floor(step / STEPS_PER_BAR) % BARS_PER_LOOP;
    if (inBar === 0) this.beginBar(bar, when);

    this.playArp(bar, inBar, when);
    if (this.barCalm) return;
    this.playDrums(bar, inBar, when);
    this.playBass(bar, inBar, when);
    if (this.leadPlaying) this.playLead(bar, inBar, when);
  }

  private beginBar(bar: number, when: number): void {
    const before = this.barIntensity;
    this.barIntensity = this.calm ? 0 : this.intensity;
    this.barCalm = this.calm;
    // The melody comes in at the start of a phrase, not halfway through one.
    if (this.barCalm) this.leadPlaying = false;
    else if (bar % 4 === 0 && this.barIntensity >= MUSIC.LEAD_FROM) this.leadPlaying = true;
    this.setEchoTime(0.25);

    // A crash marks the top of the loop, and the moment the pace steps up.
    const stepped = [MUSIC.DRIVE_FROM, MUSIC.PEAK_FROM].some(
      (level) => before < level && this.barIntensity >= level,
    );
    if (!this.barCalm && (stepped || (bar === 0 && this.barIntensity >= MUSIC.HATS_FROM))) {
      this.hit(this.kit.crash, when, DRUM_LEVEL.CRASH);
    }

    const { padGain } = this.theme.sound;
    this.play(this.chordBus, when, {
      wave: 'sawtooth',
      frequencies: this.chordHz[bar]!.map((hz) => hz / 2),
      detune: [-9, 8],
      level: padGain * (this.barCalm ? 1.2 : 1),
      attack: 0.12,
      hold: this.stepSeconds * (STEPS_PER_BAR - 1),
      release: 0.35,
      sustain: 0.85,
      cutoff: [500, lerp(900, 3200, this.barIntensity)],
      sweep: 1.2,
      q: 0.7,
    });
  }

  private playDrums(bar: number, inBar: number, when: number): void {
    const { theme, kit, barIntensity } = this;
    const lastBar = bar === BARS_PER_LOOP - 1;

    if (theme.kick[inBar] === 'x') {
      this.hit(kit.kick, when, DRUM_LEVEL.KICK);
      this.pump(when);
    }
    if (barIntensity >= MUSIC.SNARE_FROM) {
      const mark = theme.snare[inBar];
      if (mark !== '.') this.hit(kit.snare, when, DRUM_LEVEL.SNARE * (mark === 'o' ? 0.4 : 1));
      // A roll leads back to the top of the loop.
      else if (lastBar && inBar >= 10) {
        this.hit(kit.snare, when, DRUM_LEVEL.SNARE * (0.3 + 0.08 * (inBar - 10)));
      }
    }
    if (barIntensity >= MUSIC.HATS_FROM) {
      const mark = theme.hats[inBar];
      if (mark !== '.') this.hit(kit.hat, when, DRUM_LEVEL.HAT * (mark === 'o' ? 0.5 : 1));
      else if (barIntensity >= MUSIC.DRIVE_FROM) this.hit(kit.hat, when, DRUM_LEVEL.HAT * 0.45);
    }
    if (barIntensity >= MUSIC.PEAK_FROM && inBar % 4 === 2) {
      this.hit(kit.openHat, when, DRUM_LEVEL.OPEN_HAT);
    }
  }

  /** Each kick pushes the bass and chords down, and they swell back. */
  private pump(when: number): void {
    const depth = this.theme.sound.pump;
    const recover = this.stepSeconds * 3.2;
    for (const [bus, amount] of [
      [this.chordBus, depth],
      [this.bassBus, depth * 0.75],
    ] as const) {
      bus.gain.setValueAtTime(1 - amount, when);
      bus.gain.linearRampToValueAtTime(1, when + recover);
    }
  }

  private playBass(bar: number, inBar: number, when: number): void {
    const mark = this.theme.bass[inBar];
    if (mark === '.') return;
    const { sound } = this.theme;
    const root = this.bassHz[bar]!;
    const { third, fifth } = this.bassIntervals(bar);
    const hz = root * (mark === '1' ? 2 : mark === '2' ? fifth : mark === '3' ? 2 * third : 1);
    const accent = this.theme.accents[inBar] === 'x' ? 1 : 0;
    const [closed, open, q] = sound.bassFilter;
    const brightness = 0.25 + 0.75 * this.intensity;
    const settle = lerp(closed, open, brightness * 0.35);
    this.play(this.bassIn, when, {
      wave: sound.bassWave,
      frequencies: [hz],
      detune: [-6, 6],
      level: sound.bassGain * (0.8 + 0.2 * accent),
      attack: 0.004,
      hold: this.stepSeconds * sound.bassLength,
      release: 0.05,
      sustain: 0.7,
      cutoff: [settle + (open - closed) * brightness * (0.5 + 0.5 * accent), settle],
      sweep: 0.14,
      q,
    });
    // A plain sine underneath keeps the low end solid whatever the filter does.
    if (mark === '0' || mark === '1') {
      this.play(this.bassBus, when, {
        wave: 'sine',
        frequencies: [root < 42 ? root * 2 : root],
        detune: [0],
        level: 0.11,
        attack: 0.005,
        hold: this.stepSeconds * sound.bassLength,
        release: 0.05,
        sustain: 0.8,
        cutoff: [400, 400],
        sweep: 0.1,
        q: 0.5,
      });
    }
  }

  /** Third and fifth of the bar's chord, as ratios to its root. */
  private bassIntervals(bar: number): { third: number; fifth: number } {
    const root = this.bassHz[bar]!;
    let third = 1.25;
    let fifth = 1.5;
    for (const tone of this.chordHz[bar]!) {
      let semitones = Math.round(12 * Math.log2(tone / root)) % 12;
      if (semitones < 0) semitones += 12;
      if (semitones === 3 || semitones === 4) third = 2 ** (semitones / 12);
      if (semitones >= 6 && semitones <= 8) fifth = 2 ** (semitones / 12);
    }
    return { third, fifth };
  }

  private playArp(bar: number, inBar: number, when: number): void {
    const mark = this.theme.arp[inBar];
    if (mark === '.' || mark === undefined) return;
    // Behind menus only every other note plays, so it drifts instead of drives.
    if (this.barCalm && inBar % 2 === 1) return;
    const index = Number(mark);
    const hz = this.chordHz[bar]![index % 3]! * (index >= 3 ? 2 : 1);
    const { arpWave, arpGain } = this.theme.sound;
    const bright = lerp(2200, 9000, this.barCalm ? 0 : this.intensity);
    const spec: ToneSpec = {
      wave: arpWave,
      frequencies: [hz],
      detune: [-5, 5],
      level: arpGain * (inBar % 4 === 0 ? 1 : 0.8),
      attack: 0.003,
      hold: 0.03,
      release: this.stepSeconds * 1.6,
      sustain: 0.8,
      cutoff: [bright, bright * 0.35],
      sweep: 0.12,
      q: 1.5,
    };
    this.play(this.chordBus, when, spec);
    if (this.barIntensity >= MUSIC.DRIVE_FROM && inBar % 2 === 1) {
      this.play(this.chordBus, when, {
        ...spec,
        frequencies: [hz * 2],
        level: spec.level * 0.45,
      });
    }
  }

  private playLead(bar: number, inBar: number, when: number): void {
    const note = this.lead.get(bar * STEPS_PER_BAR + inBar);
    if (!note) return;
    const { leadWave, leadGain } = this.theme.sound;
    const bright = lerp(2800, 8000, this.intensity);
    // At full pace an octave below joins, which thickens rather than shrills.
    const peak = this.barIntensity >= MUSIC.PEAK_FROM;
    this.play(this.leadBus, when, {
      wave: leadWave,
      frequencies: peak ? [note.hz, note.hz / 2] : [note.hz],
      detune: [-8, 0, 8],
      level: (leadGain * (peak ? 0.8 : 1)) / 1.6,
      attack: 0.012,
      hold: this.stepSeconds * note.length * 0.85,
      release: 0.12,
      sustain: 0.65,
      cutoff: [bright, bright * 0.55],
      sweep: 0.3,
      q: 1,
    });
  }

  private hit(buffer: AudioBuffer, when: number, level: number): void {
    if (this.live.size >= MUSIC.MAX_VOICES) return;
    this.live.add(new Hit(this.context, buffer, this.drums, when, level, this.retire));
  }

  private play(destination: AudioNode, when: number, spec: ToneSpec): void {
    // Leaving a note out is far less audible than cutting off one that sounds.
    if (this.live.size >= MUSIC.MAX_VOICES) return;
    this.live.add(new Tone(this.context, spec, destination, when, this.retire));
  }
}
