/**
 * TURBINE RUSH — how energy and power-ups look: hanging in the tunnel, being
 * caught, and the shield breaking.
 *
 * The ring round a cell is exactly its catch area, and lights up while the
 * player is inside it. When one is caught it does not simply go: it is pulled in
 * along a curve, bursts low in front of the player and sends a wave of light
 * down the tunnel. Power-ups do the same in colours of their own.
 *
 * Everything runs on simulation time and is worked out from when the catch
 * happened, so a paused run holds still and nothing is kept between frames.
 */

import { Color, Group, Mesh } from 'three';
import { ENERGY } from '../config/EnergyConfig';
import { POWER, type PowerKind } from '../config/PowerConfig';
import { VISUAL } from '../config/VisualConfig';
import type { EnergyPickup, Game } from '../game/Game';
import { clamp } from '../utils/MathUtils';
import { mulberry32 } from '../utils/Random';
import { catchRadius } from '../world/EnergyField';
import { GEM, STREAK, instanced } from './Geometries';
import { MATERIALS } from './Materials';
import { SHARED_UNIFORMS } from './Shading';
import { ORDER, attribute } from './WorldView';

/** Catches that can be on screen together. They last half a second. */
const MAX_CATCHES = 4;
const MAX_GEMS = ENERGY.MAX_CELLS + MAX_CATCHES + VISUAL.SMASH_CHUNKS;
const TRAIL = 7;
const MAX_SPARKS =
  ENERGY.MAX_CELLS * 3 + (MAX_CATCHES + 1) * (TRAIL + 4 + VISUAL.ENERGY_SURGE_SPARKS);

const GLOW = 0;
const RING = 1;
/** The badges' kinds. */
const BADGE: Readonly<Record<PowerKind, number>> = { SHIELD: 4, MAGNET: 5, SLOW: 6 };
/** Where the shader draws the ring, as a fraction of its quad. */
const RING_AT = 0.86;
/** Added to a kind that should also darken what is behind it. */
const SHADED = 2;

const GEM_ATTRIBUTES = { iPlace: 4, iLook: 4, iTint: 3 } as const;
const SPARK_ATTRIBUTES = { iPlace: 4, iLook: 4, iTint: 3 } as const;

interface Catch {
  /** Simulation time of the catch, or -1 when the slot is free. */
  at: number;
  x: number;
  y: number;
  z: number;
  core: boolean;
  surge: boolean;
  power: PowerKind | null;
  /** Seconds it takes to come in, and how fast the tunnel carries it meanwhile. */
  pull: number;
  carry: number;
  /** Which way the pull curves, and the burst's own random stream. */
  bend: number;
  seed: number;
}

const ENERGY_TINT = new Color(VISUAL.ENERGY_COLOR);
const POWER_TINT: Readonly<Record<PowerKind, Color>> = {
  SHIELD: new Color(VISUAL.POWER_COLORS.SHIELD),
  MAGNET: new Color(VISUAL.POWER_COLORS.MAGNET),
  SLOW: new Color(VISUAL.POWER_COLORS.SLOW),
};

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t) * (1 - t);

export class EnergyView {
  readonly group = new Group();
  private readonly gems = new Mesh(
    instanced(GEM, MAX_GEMS, GEM_ATTRIBUTES),
    MATERIALS.energy,
  );
  private readonly sparks = new Mesh(
    instanced(STREAK, MAX_SPARKS, SPARK_ATTRIBUTES),
    MATERIALS.spark,
  );
  private readonly catches: Catch[] = Array.from({ length: MAX_CATCHES }, () => ({
    at: -1,
    x: 0,
    y: 0,
    z: 0,
    core: false,
    surge: false,
    power: null,
    pull: VISUAL.ENERGY_PULL_SECONDS,
    carry: 0,
    bend: 1,
    seed: 0,
  }));
  private nextCatch = 0;
  /** The last obstacle a shield smashed: when, how hard, and where the ship was. */
  private readonly smashed = { at: -1, broke: false, seed: 0 };
  /** What the next gem or spark is coloured. */
  private tint: Color = ENERGY_TINT;
  private gemCount = 0;
  private sparkCount = 0;
  /** The player's effects setting, in [0, 1]. The catch is never fully hidden. */
  private strength = 1;

  constructor(private readonly reducedMotion: boolean) {
    this.gems.renderOrder = ORDER.OBSTACLE;
    this.sparks.renderOrder = ORDER.SPARK;
    for (const mesh of [this.gems, this.sparks]) {
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
  }

  setStrength(value: number): void {
    this.strength = 0.4 + 0.6 * clamp(value, 0, 1);
  }

  /** Starts the show for a caught cell or power-up. `speed` is the tunnel's. */
  collect(
    pickup: Readonly<EnergyPickup>,
    time: number,
    speed: number,
    power: PowerKind | null = null,
  ): void {
    const slot = this.catches[this.nextCatch % MAX_CATCHES]!;
    this.nextCatch += 1;
    slot.at = time;
    slot.x = pickup.x;
    slot.y = pickup.y;
    // One touched from the side may be level with the camera; start it in view.
    slot.z = Math.min(-pickup.ahead, -1.8);
    slot.power = power;
    slot.core = power === null && pickup.core;
    slot.surge = power === null && pickup.surge;
    slot.pull = pickup.pulled ? VISUAL.MAGNET_PULL_SECONDS : VISUAL.ENERGY_PULL_SECONDS;
    slot.carry = pickup.pulled ? speed : 0;
    slot.bend = this.nextCatch % 2 === 0 ? 1 : -1;
    slot.seed = this.nextCatch * 7919;
  }

  /** Throws the pieces of a smashed obstacle about. */
  smash(broke: boolean, time: number): void {
    this.smashed.at = time;
    this.smashed.broke = broke;
    this.smashed.seed += 1;
  }

  sync(game: Game, distance: number, cameraX: number, cameraY: number): void {
    this.gemCount = 0;
    this.sparkCount = 0;
    this.drawCells(game, distance);
    let wave = 0;
    SHARED_UNIFORMS.uWave.value.set(0, 0);
    for (const slot of this.catches) {
      if (slot.at < 0) continue;
      const age = game.time - slot.at;
      if (age < 0 || age > slot.pull + VISUAL.ENERGY_WAVE_SECONDS) {
        slot.at = -1;
        continue;
      }
      this.tint = slot.power ? POWER_TINT[slot.power] : ENERGY_TINT;
      if (age < slot.pull) this.drawPull(slot, age, cameraX, cameraY);
      else {
        const since = age - slot.pull;
        this.drawBurst(slot, since, cameraX, cameraY);
        // One wave at a time: the newest.
        if (slot.at > wave) {
          wave = slot.at;
          this.setWave(slot, since);
        }
      }
    }
    this.drawSmash(game.time, cameraX, cameraY);
    this.upload(this.gems, this.gemCount, GEM_ATTRIBUTES);
    this.upload(this.sparks, this.sparkCount, SPARK_ATTRIBUTES);
  }

  /** The cells still ahead, each with its halo and the ring to fly through. */
  private drawCells(game: Game, distance: number): void {
    const { player } = game;
    const magnet = game.powers.hasMagnet;
    for (const cell of game.world.energy.cells) {
      const z = distance - cell.zeroDistance;
      const size = cell.core ? ENERGY.CORE_SIZE : ENERGY.CELL_SIZE;
      const radius = catchRadius(cell.core);
      const seconds = -z / Math.max(1, game.speed);
      const off = Math.hypot(player.x - cell.x, player.y - cell.y);
      // 1 once inside the ring and close: hold this line and it is caught.
      // The magnet brings energy in from anywhere, so everything near lights up.
      const lined = magnet && cell.power === null ? 1 : clamp((radius + 0.2 - off) / 0.2, 0, 1);
      const lock = lined * clamp((1.3 - seconds) / 0.5, 0, 1);
      const near = clamp((150 + z) / 70, 0, 1);
      if (cell.power !== null) {
        this.drawPower(cell.power, cell.x, cell.y, z, radius, lock, near, game.time);
        continue;
      }
      this.tint = ENERGY_TINT;
      const beat = 0.5 + 0.5 * Math.sin(game.time * (cell.core ? 7 : 4.5) + cell.x);
      const glow = cell.core ? VISUAL.ENERGY_CORE_GLOW : VISUAL.ENERGY_GLOW;
      this.gem(cell.x, cell.y, z, size * (1 + 0.12 * lock), glow * (1 + 0.6 * lock), 2.4 + 5 * lock);
      // Fade in out of the distance, so nothing pops.
      if (near <= 0) continue;
      this.spark(
        GLOW + SHADED,
        cell.x,
        cell.y,
        // Behind the gem, so it is the wall that darkens and not the cell.
        z - size,
        size * (2.7 + 0.35 * beat + 0.5 * lock),
        near * (0.7 + 0.35 * lock),
      );
      this.spark(RING + SHADED, cell.x, cell.y, z, radius / RING_AT, near * ((cell.core ? 1.1 : 0.7) + 1.4 * lock));
    }
  }

  /** A power-up: its badge, a halo, and the ring to fly through. */
  private drawPower(
    kind: PowerKind,
    x: number,
    y: number,
    z: number,
    radius: number,
    lock: number,
    near: number,
    time: number,
  ): void {
    if (near <= 0) return;
    this.tint = POWER_TINT[kind];
    const beat = 0.5 + 0.5 * Math.sin(time * 5 + x);
    const size = POWER.SIZE * (1 + 0.05 * beat + 0.12 * lock);
    this.spark(GLOW + SHADED, x, y, z - 0.6, size * (2.3 + 0.3 * beat), near * (1.1 + 0.5 * lock));
    this.spark(BADGE[kind], x, y, z, size, near);
    this.spark(RING + SHADED, x, y, z, radius / RING_AT, near * (1.1 + 1.4 * lock));
  }

  /**
   * An obstacle smashed by the shield. It was level with the camera when it
   * went, so its pieces start a little way down the tunnel, where they can be
   * seen, and fly outwards and back past the ship.
   */
  private drawSmash(time: number, cameraX: number, cameraY: number): void {
    const { at, broke, seed } = this.smashed;
    const t = (time - at) / VISUAL.SMASH_SECONDS;
    if (at < 0 || t < 0 || t >= 1) return;
    this.tint = POWER_TINT.SHIELD;
    const fade = (1 - t) * (1 - t);
    SHARED_UNIFORMS.uWaveTint.value.copy(this.tint);
    SHARED_UNIFORMS.uWave.value.set(
      this.reducedMotion ? 0 : VISUAL.ENERGY_WAVE_LENGTH * t,
      this.reducedMotion ? 0 : (broke ? 1 : 0.5) * VISUAL.SMASH_WAVE_GLOW * (1 - t) * this.strength,
    );
    this.spark(GLOW, cameraX, cameraY, -6, 3 + 5 * easeOut(t), 1.3 * fade * this.strength);
    if (this.reducedMotion) return;
    this.spark(RING, cameraX, cameraY, -6, 1 + 9 * easeOut(t), 1.6 * fade * this.strength);
    const rng = mulberry32(seed * 6007 + 5);
    for (let i = 0; i < VISUAL.SMASH_CHUNKS; i += 1) {
      const angle = ((i + rng()) / VISUAL.SMASH_CHUNKS) * Math.PI * 2;
      const start = 1.2 + 5 * rng();
      const out = start + (7 + 12 * rng()) * easeOut(t);
      const x = cameraX + Math.cos(angle) * out;
      const y = cameraY + Math.sin(angle) * out;
      const z = -(5 + 12 * rng()) + 9 * t * t;
      const size = (0.3 + 0.75 * rng() * rng()) * (1 - t * t);
      const tilt = angle + (rng() - 0.5) * 9 * t;
      const flat = 0.35 + 0.4 * rng();
      // Pieces of the wall, and splinters of the shield among them.
      const splinter = i % 4 === 0;
      this.tint = splinter
        ? POWER_TINT.SHIELD
        : i % 2 === 0
          ? SHARED_UNIFORMS.uPrimary.value
          : SHARED_UNIFORMS.uSecondary.value;
      this.gem(x, y, z, size, splinter ? 1.8 : 0.9, 26 * (rng() - 0.5), tilt, flat);
      if (i % 2 === 0) continue;
      this.tint = POWER_TINT.SHIELD;
      this.spark(GLOW, x, y, z, 0.07, 2.4 * fade * this.strength, angle, 1.5 + 9 * (1 - t));
    }
  }

  /** Where a caught cell is on its way in. `t` runs from 0 to 1. */
  private pullAt(slot: Catch, t: number, cameraX: number, cameraY: number): [number, number, number] {
    // From afar the way in is most of the show, so it moves off at once.
    const k = slot.carry > 0 ? t * (0.45 + 0.55 * t) : t * t * (0.4 + 0.6 * t);
    const bend = this.reducedMotion ? 0 : Math.sin(Math.PI * t) * 0.55 * slot.bend;
    const dx = cameraX - slot.x;
    const dy = cameraY + VISUAL.ENERGY_BURST_Y - slot.y;
    const length = Math.hypot(dx, dy) || 1;
    return [
      slot.x + dx * k - (dy / length) * bend,
      slot.y + dy * k + (dx / length) * bend,
      // Never slower than the wall it hung beside, or that would overtake it.
      Math.min(
        VISUAL.ENERGY_BURST_Z,
        Math.max(slot.z + (VISUAL.ENERGY_BURST_Z - slot.z) * k, slot.z + slot.carry * slot.pull * t * 1.1),
      ),
    ];
  }

  private drawPull(slot: Catch, age: number, cameraX: number, cameraY: number): void {
    const t = age / slot.pull;
    const size = (slot.core ? ENERGY.CORE_SIZE : ENERGY.CELL_SIZE) * (slot.carry > 0 ? 1.5 - 0.5 * t : 1);
    const [x, y, z] = this.pullAt(slot, t, cameraX, cameraY);
    // It shrinks as it comes, so it never fills the view.
    if (slot.power) this.spark(BADGE[slot.power], x, y, z, POWER.SIZE * (1 - 0.72 * t), 1 + t);
    else this.gem(x, y, z, size * (1 - 0.72 * t), 3 + 3 * t, 16);
    this.spark(GLOW, x, y, z, size * (2.6 - 1.5 * t), 0.9 * this.strength);
    // The ring it was in snaps shut.
    const ring = catchRadius(slot.core) * (1 - easeOut(t)) + 0.1;
    this.spark(RING, slot.x, slot.y, slot.z * (1 - t) - 0.5, ring, 1.5 * (1 - t) * this.strength);
    if (this.reducedMotion) return;
    for (let i = 1; i <= TRAIL; i += 1) {
      const back = t - i * 0.07;
      if (back <= 0) break;
      const [tx, ty, tz] = this.pullAt(slot, back, cameraX, cameraY);
      const fade = 1 - i / (TRAIL + 1);
      this.spark(GLOW, tx, ty, tz, size * (1.5 - back) * fade, 0.6 * fade * this.strength);
    }
  }

  private drawBurst(slot: Catch, since: number, cameraX: number, cameraY: number): void {
    const t = since / VISUAL.ENERGY_BURST_SECONDS;
    if (t >= 1) return;
    const x = cameraX;
    const y = cameraY + VISUAL.ENERGY_BURST_Y;
    const z = VISUAL.ENERGY_BURST_Z;
    const scale = slot.surge || slot.power ? 1.7 : slot.core ? 1.3 : 1;
    const fade = (1 - t) * (1 - t);
    const out = easeOut(t);
    this.spark(GLOW, x, y, z, (0.5 + 0.9 * out) * scale, 1.5 * fade * fade * this.strength);
    if (this.reducedMotion) return;
    this.spark(RING, x, y, z, (0.25 + 1.7 * out) * scale, 1.5 * fade * this.strength);
    if (slot.surge || slot.core || slot.power) {
      // A second ring, chasing the first.
      const late = clamp((t - 0.16) / 0.84, 0, 1);
      if (late > 0) this.spark(RING, x, y, z, (0.2 + 2.3 * easeOut(late)) * scale, 1.1 * (1 - late) ** 2 * this.strength);
    }
    const rng = mulberry32(slot.seed);
    const count = slot.surge || slot.power ? VISUAL.ENERGY_SURGE_SPARKS : VISUAL.ENERGY_SPARKS;
    for (let i = 0; i < count; i += 1) {
      const angle = ((i + rng() * 0.8) / count) * Math.PI * 2;
      const reach = (1 + 1.5 * rng()) * scale;
      const life = clamp(t / (0.6 + 0.4 * rng()), 0, 1);
      const far = easeOut(life) * reach;
      this.spark(
        GLOW,
        x + Math.cos(angle) * (0.2 + far),
        y + Math.sin(angle) * (0.2 + far),
        // Swept back past the player, as everything in the tunnel is.
        z + far * 0.35,
        0.05 * (1 - 0.6 * life),
        2.6 * (1 - life) * this.strength,
        angle,
        // Long while fast, a dot as it dies.
        1.5 + 6 * (1 - life),
      );
    }
  }

  private setWave(slot: Catch, since: number): void {
    if (this.reducedMotion) return;
    const t = clamp(since / VISUAL.ENERGY_WAVE_SECONDS, 0, 1);
    const glow = slot.power
      ? VISUAL.POWER_WAVE_GLOW
      : slot.surge
        ? VISUAL.ENERGY_SURGE_WAVE_GLOW
        : VISUAL.ENERGY_WAVE_GLOW;
    SHARED_UNIFORMS.uWaveTint.value.copy(slot.power ? POWER_TINT[slot.power] : ENERGY_TINT);
    SHARED_UNIFORMS.uWave.value.set(
      VISUAL.ENERGY_WAVE_LENGTH * t,
      glow * (slot.core && !slot.surge ? 1.35 : 1) * (1 - t) * Math.min(1, since / 0.04) * this.strength,
    );
  }

  private gem(
    x: number,
    y: number,
    z: number,
    size: number,
    glow: number,
    spin: number,
    tilt = 0,
    height = 1.35,
  ): void {
    if (this.gemCount >= MAX_GEMS) return;
    attribute(this.gems.geometry, 'iPlace').setXYZW(this.gemCount, x, y, z, size);
    attribute(this.gems.geometry, 'iLook').setXYZW(this.gemCount, glow, spin, tilt, height);
    const { r, g, b } = this.tint;
    attribute(this.gems.geometry, 'iTint').setXYZ(this.gemCount, r, g, b);
    this.gemCount += 1;
  }

  private spark(
    kind: number,
    x: number,
    y: number,
    z: number,
    size: number,
    light: number,
    angle = 0,
    stretch = 1,
  ): void {
    if (this.sparkCount >= MAX_SPARKS) return;
    attribute(this.sparks.geometry, 'iPlace').setXYZW(this.sparkCount, x, y, z, size);
    attribute(this.sparks.geometry, 'iLook').setXYZW(this.sparkCount, kind, light, angle, stretch);
    const { r, g, b } = this.tint;
    attribute(this.sparks.geometry, 'iTint').setXYZ(this.sparkCount, r, g, b);
    this.sparkCount += 1;
  }

  private upload(mesh: Mesh, count: number, sizes: Readonly<Record<string, number>>): void {
    const geometry = mesh.geometry as typeof this.gems.geometry;
    geometry.instanceCount = count;
    mesh.visible = count > 0;
    if (count === 0) return;
    for (const [name, size] of Object.entries(sizes)) {
      const data = attribute(geometry, name);
      data.clearUpdateRanges();
      data.addUpdateRange(0, count * size);
      data.needsUpdate = true;
    }
  }

  /** Forgets every catch and hides everything, for a new run or the menu. */
  clear(): void {
    for (const slot of this.catches) slot.at = -1;
    this.smashed.at = -1;
    SHARED_UNIFORMS.uWave.value.set(0, 0);
    this.gems.visible = false;
    this.sparks.visible = false;
  }

  get drawCalls(): number {
    return (this.gems.visible ? 1 : 0) + (this.sparks.visible ? 1 : 0);
  }

  dispose(): void {
    this.gems.geometry.dispose();
    this.sparks.geometry.dispose();
  }
}
