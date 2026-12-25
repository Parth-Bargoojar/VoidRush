/**
 * VOIDRUSH — the bridge from simulation state to Three.js objects.
 *
 * Two ideas keep this cheap:
 *
 *  1. Obstacle meshes are built from `getSolidVolumes`' own source data, the
 *     `parts` array. The rendered geometry and the collision geometry are the
 *     same list, so a solid that is visible but not collidable cannot exist.
 *
 *  2. Instance data is written once, when a body or tunnel segment appears.
 *     Per frame an obstacle body moves by one position and one rotation, and
 *     the whole tunnel by a single uniform.
 */

import { Group, Mesh, type InstancedBufferAttribute, type InstancedBufferGeometry, type Object3D } from 'three';
import { ENERGY } from '../config/EnergyConfig';
import { RENDER, WORLD } from '../config/GameConfig';
import type { StreakSpec } from '../config/Looks';
import { WALL_PATTERNS } from '../config/TunnelConfig';
import type { BaseObstacle, RenderBody } from '../obstacles/Obstacle';
import type { ObstacleTransform } from '../types';
import { mulberry32 } from '../utils/Random';
import { FITTINGS_PER_SEGMENT, wallRadius } from '../world/TunnelGenerator';
import type { EnergyCell } from '../world/EnergyField';
import type { TunnelSegment } from '../world/TunnelSegment';
import { BEVEL_BOX, BEVEL_RING, GEM, HULL_SEGMENT, STREAK, instanced } from './Geometries';
import { MATERIALS, ROLE_INDEX, STREAK_UNIFORMS } from './Materials';
import { wrapDistance } from './Shading';

const SCRATCH_TRANSFORM: ObstacleTransform = { tx: 0, ty: 0, theta: 0 };
const SCRATCH_BODIES: RenderBody[] = [];

/** Draw order: obstacles first, so the hull behind them is never shaded. */
const ORDER = Object.freeze({ OBSTACLE: 0, FITTING: 1, HULL: 2, STREAK: 3 });

function attribute(geometry: InstancedBufferGeometry, name: string): InstancedBufferAttribute {
  return geometry.getAttribute(name) as InstancedBufferAttribute;
}

/* ------------------------------------------------------------------ *
 * Tunnel
 * ------------------------------------------------------------------ */

/** The hull and its machinery: two draw calls for the whole tunnel. */
export class TunnelView {
  readonly group = new Group();
  private readonly hull = new Mesh(
    instanced(HULL_SEGMENT, WORLD.SEGMENT_COUNT, { iPlace: 4, iShape: 4 }),
    MATERIALS.hull,
  );
  private readonly fittings = new Mesh(
    instanced(BEVEL_BOX, WORLD.SEGMENT_COUNT * FITTINGS_PER_SEGMENT, { iPlace: 4, iSize: 3 }),
    MATERIALS.fitting,
  );
  private readonly built = new Int32Array(WORLD.SEGMENT_COUNT).fill(-1);

  constructor() {
    this.hull.geometry.instanceCount = WORLD.SEGMENT_COUNT;
    this.fittings.geometry.instanceCount = WORLD.SEGMENT_COUNT * FITTINGS_PER_SEGMENT;
    this.hull.renderOrder = ORDER.HULL;
    this.fittings.renderOrder = ORDER.FITTING;
    for (const mesh of [this.hull, this.fittings]) {
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
  }

  /** Rewrites the instances of any segment that has been re-seeded. */
  sync(segments: readonly TunnelSegment[]): void {
    for (let i = 0; i < segments.length && i < WORLD.SEGMENT_COUNT; i += 1) {
      const segment = segments[i]!;
      if (this.built[i] === segment.revision) continue;
      this.built[i] = segment.revision;
      this.build(i, segment);
    }
  }

  private build(slot: number, segment: TunnelSegment): void {
    const { near, far } = segment;
    const start = wrapDistance(segment.zeroDistance);
    const place = attribute(this.hull.geometry, 'iPlace');
    const shape = attribute(this.hull.geometry, 'iShape');
    place.setXYZW(slot, start, wallRadius(near), wallRadius(far), (segment.index * 0.618034) % 1);
    shape.setXYZW(slot, near.roll, far.roll, near.roughness, WALL_PATTERNS.indexOf(near.pattern));
    place.needsUpdate = true;
    shape.needsUpdate = true;

    const fittingPlace = attribute(this.fittings.geometry, 'iPlace');
    const fittingSize = attribute(this.fittings.geometry, 'iSize');
    for (let i = 0; i < FITTINGS_PER_SEGMENT; i += 1) {
      const index = slot * FITTINGS_PER_SEGMENT + i;
      const fitting = segment.pattern[i];
      if (fitting) {
        fittingPlace.setXYZW(
          index,
          fitting.angle,
          wrapDistance(segment.zeroDistance + fitting.along),
          fitting.radius,
          fitting.height,
        );
        fittingSize.setXYZ(index, fitting.halfWidth, fitting.halfLength, fitting.tint);
      } else {
        // Zero size: the triangles collapse and nothing is drawn.
        fittingPlace.setXYZW(index, 0, 0, 0, 0);
        fittingSize.setXYZ(index, 0, 0, 0);
      }
    }
    fittingPlace.needsUpdate = true;
    fittingSize.needsUpdate = true;
  }

  get drawCalls(): number {
    return 2;
  }

  dispose(): void {
    this.hull.geometry.dispose();
    this.fittings.geometry.dispose();
  }
}

/* ------------------------------------------------------------------ *
 * Dust
 * ------------------------------------------------------------------ */

const STREAK_COUNT = 140;

/** Dust streaking past between the player's area and the wall. */
export class DustView {
  readonly mesh = new Mesh(instanced(STREAK, STREAK_COUNT, { iPlace: 4 }), MATERIALS.streak);

  constructor() {
    const rng = mulberry32(0xd057);
    const place = attribute(this.mesh.geometry, 'iPlace');
    for (let i = 0; i < STREAK_COUNT; i += 1) {
      place.setXYZW(i, rng() * Math.PI * 2, rng() * 160, 11.5 + rng() * 3.5, 0.3 + 0.7 * rng());
    }
    this.mesh.geometry.instanceCount = STREAK_COUNT;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = ORDER.STREAK;
  }

  /** Multiplies the length that speed gives. */
  private lengthScale = 1;

  setStyle(style: StreakSpec): void {
    this.lengthScale = style.length;
    STREAK_UNIFORMS.uStreakWidth.value = style.width;
    STREAK_UNIFORMS.uStreakGlow.value = style.glow;
    STREAK_UNIFORMS.uStreakTint.value = style.colours ? 1 : 0;
    STREAK_UNIFORMS.uStreakRainbow.value = style.rainbow ? 1 : 0;
    if (style.colours) {
      STREAK_UNIFORMS.uStreakA.value.setHex(style.colours[0]);
      STREAK_UNIFORMS.uStreakB.value.setHex(style.colours[1]);
    }
  }

  sync(distance: number, speed: number): void {
    STREAK_UNIFORMS.uStreakDistance.value = distance % 160;
    // About as far as the dust moves while a frame of film is exposed.
    STREAK_UNIFORMS.uStreakLength.value = (0.3 + speed * 0.03) * this.lengthScale;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}

/* ------------------------------------------------------------------ *
 * Energy
 * ------------------------------------------------------------------ */

/** Every live energy cell in one draw call. */
export class EnergyView {
  readonly mesh = new Mesh(instanced(GEM, ENERGY.MAX_CELLS, { iPlace: 4 }), MATERIALS.energy);

  constructor() {
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = ORDER.OBSTACLE;
  }

  sync(cells: readonly EnergyCell[], distance: number): void {
    const place = attribute(this.mesh.geometry, 'iPlace');
    const count = Math.min(cells.length, ENERGY.MAX_CELLS);
    for (let i = 0; i < count; i += 1) {
      const cell = cells[i]!;
      const size = cell.risky ? -ENERGY.RISK_SIZE : ENERGY.SIZE;
      place.setXYZW(i, cell.x, cell.y, distance - cell.zeroDistance, size);
    }
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    place.clearUpdateRanges();
    place.addUpdateRange(0, count * 4);
    place.needsUpdate = true;
  }

  clear(): void {
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  get drawCalls(): number {
    return this.mesh.visible ? 1 : 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}

/* ------------------------------------------------------------------ *
 * Obstacles
 * ------------------------------------------------------------------ */

const PART_ATTRIBUTES = { iOffset: 3, iSize: 3, iLook: 4 } as const;

/** One rigidly-moving obstacle body: boxes and rings, spinning and static. */
class BodyView {
  inUse = false;
  private readonly spinBox: Mesh<InstancedBufferGeometry>;
  private readonly spinRing: Mesh<InstancedBufferGeometry>;
  private readonly stillBox: Mesh<InstancedBufferGeometry>;
  private readonly stillRing: Mesh<InstancedBufferGeometry>;
  private readonly meshes: ReadonlyArray<Mesh<InstancedBufferGeometry>>;

  constructor(parent: Object3D) {
    const capacity = RENDER.OBSTACLE_INSTANCE_CAPACITY;
    const box = (): Mesh<InstancedBufferGeometry> =>
      new Mesh(instanced(BEVEL_BOX, capacity, PART_ATTRIBUTES), MATERIALS.obstacleBox);
    const ring = (): Mesh<InstancedBufferGeometry> =>
      new Mesh(instanced(BEVEL_RING, capacity, PART_ATTRIBUTES), MATERIALS.obstacleRing);
    this.spinBox = box();
    this.spinRing = ring();
    this.stillBox = box();
    this.stillRing = ring();
    this.meshes = [this.spinBox, this.spinRing, this.stillBox, this.stillRing];
    for (const mesh of this.meshes) {
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = ORDER.OBSTACLE;
      parent.add(mesh);
    }
  }

  /** Writes the body's parts into instance attributes. Runs once per spawn. */
  build(source: BaseObstacle, seed: number): void {
    for (const mesh of this.meshes) mesh.geometry.instanceCount = 0;
    for (const part of source.parts) {
      const mesh = part.spins
        ? part.ring ? this.spinRing : this.spinBox
        : part.ring ? this.stillRing : this.stillBox;
      const geometry = mesh.geometry;
      const index = geometry.instanceCount;
      if (index >= RENDER.OBSTACLE_INSTANCE_CAPACITY) continue;
      attribute(geometry, 'iOffset').setXYZ(index, part.ox, part.oy, part.oz);
      attribute(geometry, 'iSize').setXYZ(index, part.hx, part.ring ? part.inner : part.hy, part.hz);
      attribute(geometry, 'iLook').setXYZW(
        index,
        Math.cos(part.rot),
        Math.sin(part.rot),
        ROLE_INDEX[part.role],
        seed,
      );
      geometry.instanceCount = index + 1;
    }
    for (const mesh of this.meshes) {
      const count = mesh.geometry.instanceCount;
      mesh.visible = count > 0;
      if (count === 0) continue;
      for (const [name, size] of Object.entries(PART_ATTRIBUTES)) {
        const data = attribute(mesh.geometry, name);
        // Upload only the part of the buffer in use.
        data.clearUpdateRanges();
        data.addUpdateRange(0, count * size);
        data.needsUpdate = true;
      }
    }
  }

  /** Per-frame update: one position and one rotation, whatever the part count. */
  place(source: BaseObstacle, z: number, time: number): void {
    const transform = source.transformAt(time, SCRATCH_TRANSFORM);
    for (const mesh of this.meshes) {
      if (!mesh.visible) continue;
      mesh.position.set(transform.tx, transform.ty, z);
      if (mesh === this.spinBox || mesh === this.spinRing) mesh.rotation.z = transform.theta;
    }
  }

  get drawCalls(): number {
    let calls = 0;
    for (const mesh of this.meshes) if (mesh.visible) calls += 1;
    return calls;
  }

  /** Shows every mesh, so shaders can be compiled before the first obstacle. */
  setVisible(visible: boolean): void {
    for (const mesh of this.meshes) mesh.visible = visible;
  }

  release(): void {
    this.inUse = false;
    this.setVisible(false);
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.geometry.dispose();
  }
}

export class ObstacleView {
  readonly group = new Group();
  private readonly pool: BodyView[] = [];
  /** Bodies currently assigned to a live obstacle, keyed by obstacle id. */
  private readonly assigned = new Map<number, BodyView[]>();
  private activeDrawCalls = 0;

  constructor() {
    this.pool.push(new BodyView(this.group));
  }

  /** Runs `compile` with one of everything visible. */
  precompile(compile: () => void): void {
    const body = this.pool[0]!;
    body.setVisible(true);
    compile();
    body.setVisible(false);
  }

  /**
   * Reconciles the live obstacle list with the mesh pool, then places every
   * body. Bodies are built only when an obstacle id first appears.
   */
  sync(active: readonly BaseObstacle[], distance: number, time: number): void {
    // Retire bodies whose obstacle has been recycled.
    for (const [id, bodies] of this.assigned) {
      if (!active.some((obstacle) => obstacle.id === id)) {
        for (const body of bodies) body.release();
        this.assigned.delete(id);
      }
    }

    this.activeDrawCalls = 0;
    for (const obstacle of active) {
      const count = obstacle.renderBodies(SCRATCH_BODIES);
      let bodies = this.assigned.get(obstacle.id);
      const isNew = bodies === undefined || bodies.length !== count;

      if (isNew) {
        if (bodies) for (const body of bodies) body.release();
        bodies = [];
        for (let i = 0; i < count; i += 1) bodies.push(this.acquire());
        this.assigned.set(obstacle.id, bodies);
      }

      for (let i = 0; i < count; i += 1) {
        const slot = SCRATCH_BODIES[i]!;
        const body = bodies![i]!;
        if (isNew) body.build(slot.source, ((obstacle.id * 7 + i) * 0.618034) % 1);
        body.place(slot.source, distance - obstacle.zeroDistance + slot.zOffset, time);
        this.activeDrawCalls += body.drawCalls;
      }
    }
  }

  /** Drops every assignment, for a restart or a return to the menu. */
  clear(): void {
    for (const bodies of this.assigned.values()) {
      for (const body of bodies) body.release();
    }
    this.assigned.clear();
    this.activeDrawCalls = 0;
  }

  private acquire(): BodyView {
    for (const body of this.pool) {
      if (!body.inUse) {
        body.inUse = true;
        return body;
      }
    }
    const body = new BodyView(this.group);
    body.inUse = true;
    this.pool.push(body);
    return body;
  }

  get drawCalls(): number {
    return this.activeDrawCalls;
  }

  get bodyCount(): number {
    return this.pool.length;
  }

  dispose(): void {
    for (const body of this.pool) body.dispose();
  }
}
