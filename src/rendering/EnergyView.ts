/**
 * TURBINE RUSH — how energy looks: the cells, and what happens when one is
 * caught.
 *
 * The ring round a cell is exactly its catch area, and lights up while the
 * player is inside it. When a cell is caught it does not simply go: it is pulled in along a curve,
 * bursts low in front of the player and sends a wave of light down the tunnel.
 *
 * Everything runs on simulation time and is worked out from when the catch
 * happened, so a paused run holds still and nothing is kept between frames.
 */

import { Group, Mesh } from 'three';
import { ENERGY } from '../config/EnergyConfig';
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
const MAX_GEMS = ENERGY.MAX_CELLS + MAX_CATCHES;
const TRAIL = 7;
const MAX_SPARKS =
  ENERGY.MAX_CELLS * 2 + MAX_CATCHES * (TRAIL + 4 + VISUAL.ENERGY_SURGE_SPARKS);

const GLOW = 0;
const RING = 1;
/** Where the shader draws the ring, as a fraction of its quad. */
const RING_AT = 0.86;
/** Added to a kind that should also darken what is behind it. */
const SHADED = 2;

interface Catch {
  /** Simulation time of the catch, or -1 when the slot is free. */
  at: number;
  x: number;
  y: number;
  z: number;
  core: boolean;
  surge: boolean;
  /** Which way the pull curves, and the burst's own random stream. */
  bend: number;
  seed: number;
}

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t) * (1 - t);

export class EnergyView {
  readonly group = new Group();
  private readonly gems = new Mesh(
    instanced(GEM, MAX_GEMS, { iPlace: 4, iLook: 2 }),
    MATERIALS.energy,
  );
  private readonly sparks = new Mesh(
    instanced(STREAK, MAX_SPARKS, { iPlace: 4, iLook: 4 }),
    MATERIALS.spark,
  );
  private readonly catches: Catch[] = Array.from({ length: MAX_CATCHES }, () => ({
    at: -1,
    x: 0,
    y: 0,
    z: 0,
    core: false,
    surge: false,
    bend: 1,
    seed: 0,
  }));
  private nextCatch = 0;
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

  /** Starts the show for a caught cell. */
  collect(pickup: Readonly<EnergyPickup>, time: number): void {
    const slot = this.catches[this.nextCatch % MAX_CATCHES]!;
    this.nextCatch += 1;
    slot.at = time;
    slot.x = pickup.x;
    slot.y = pickup.y;
    // One touched from the side may be level with the camera; start it in view.
    slot.z = Math.min(-pickup.ahead, -1.8);
    slot.core = pickup.core;
    slot.surge = pickup.surge;
    slot.bend = this.nextCatch % 2 === 0 ? 1 : -1;
    slot.seed = this.nextCatch * 7919;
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
      if (age < 0 || age > VISUAL.ENERGY_PULL_SECONDS + VISUAL.ENERGY_WAVE_SECONDS) {
        slot.at = -1;
        continue;
      }
      if (age < VISUAL.ENERGY_PULL_SECONDS) this.drawPull(slot, age, cameraX, cameraY);
      else {
        const since = age - VISUAL.ENERGY_PULL_SECONDS;
        this.drawBurst(slot, since, cameraX, cameraY);
        // One wave at a time: the newest.
        if (slot.at > wave) {
          wave = slot.at;
          this.setWave(slot, since);
        }
      }
    }
    this.upload(this.gems, this.gemCount, { iPlace: 4, iLook: 2 });
    this.upload(this.sparks, this.sparkCount, { iPlace: 4, iLook: 4 });
  }

  /** The cells still ahead, each with its halo and the ring to fly through. */
  private drawCells(game: Game, distance: number): void {
    const { player } = game;
    for (const cell of game.world.energy.cells) {
      const z = distance - cell.zeroDistance;
      const size = cell.core ? ENERGY.CORE_SIZE : ENERGY.CELL_SIZE;
      const radius = catchRadius(cell.core);
      const seconds = -z / Math.max(1, game.speed);
      const off = Math.hypot(player.x - cell.x, player.y - cell.y);
      // 1 once inside the ring and close: hold this line and it is caught.
      const lock = clamp((radius + 0.2 - off) / 0.2, 0, 1) * clamp((1.3 - seconds) / 0.5, 0, 1);
      const beat = 0.5 + 0.5 * Math.sin(game.time * (cell.core ? 7 : 4.5) + cell.x);
      const glow = cell.core ? VISUAL.ENERGY_CORE_GLOW : VISUAL.ENERGY_GLOW;
      this.gem(cell.x, cell.y, z, size * (1 + 0.12 * lock), glow * (1 + 0.6 * lock), 2.4 + 5 * lock);
      // Fade in out of the distance, so nothing pops.
      const near = clamp((150 + z) / 70, 0, 1);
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

  /** Where a caught cell is on its way in. `t` runs from 0 to 1. */
  private pullAt(slot: Catch, t: number, cameraX: number, cameraY: number): [number, number, number] {
    const k = t * t * (0.4 + 0.6 * t);
    const bend = this.reducedMotion ? 0 : Math.sin(Math.PI * t) * 0.55 * slot.bend;
    const dx = cameraX - slot.x;
    const dy = cameraY + VISUAL.ENERGY_BURST_Y - slot.y;
    const length = Math.hypot(dx, dy) || 1;
    return [
      slot.x + dx * k - (dy / length) * bend,
      slot.y + dy * k + (dx / length) * bend,
      slot.z + (VISUAL.ENERGY_BURST_Z - slot.z) * k,
    ];
  }

  private drawPull(slot: Catch, age: number, cameraX: number, cameraY: number): void {
    const t = age / VISUAL.ENERGY_PULL_SECONDS;
    const size = slot.core ? ENERGY.CORE_SIZE : ENERGY.CELL_SIZE;
    const [x, y, z] = this.pullAt(slot, t, cameraX, cameraY);
    // It shrinks as it comes, so it never fills the view.
    this.gem(x, y, z, size * (1 - 0.72 * t), 3 + 3 * t, 16);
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
    const scale = slot.surge ? 1.7 : slot.core ? 1.3 : 1;
    const fade = (1 - t) * (1 - t);
    const out = easeOut(t);
    this.spark(GLOW, x, y, z, (0.5 + 0.9 * out) * scale, 1.5 * fade * fade * this.strength);
    if (this.reducedMotion) return;
    this.spark(RING, x, y, z, (0.25 + 1.7 * out) * scale, 1.5 * fade * this.strength);
    if (slot.surge || slot.core) {
      // A second ring, chasing the first.
      const late = clamp((t - 0.16) / 0.84, 0, 1);
      if (late > 0) this.spark(RING, x, y, z, (0.2 + 2.3 * easeOut(late)) * scale, 1.1 * (1 - late) ** 2 * this.strength);
    }
    const rng = mulberry32(slot.seed);
    const count = slot.surge ? VISUAL.ENERGY_SURGE_SPARKS : VISUAL.ENERGY_SPARKS;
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
    const glow = slot.surge ? VISUAL.ENERGY_SURGE_WAVE_GLOW : VISUAL.ENERGY_WAVE_GLOW;
    SHARED_UNIFORMS.uWave.value.set(
      VISUAL.ENERGY_WAVE_LENGTH * t,
      glow * (slot.core && !slot.surge ? 1.35 : 1) * (1 - t) * Math.min(1, since / 0.04) * this.strength,
    );
  }

  private gem(x: number, y: number, z: number, size: number, glow: number, spin: number): void {
    if (this.gemCount >= MAX_GEMS) return;
    attribute(this.gems.geometry, 'iPlace').setXYZW(this.gemCount, x, y, z, size);
    attribute(this.gems.geometry, 'iLook').setXY(this.gemCount, glow, spin);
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
