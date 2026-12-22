/**
 * VOIDRUSH — obstacles made of several independently moving rigid bodies.
 *
 * A base obstacle moves as one rigid piece: a single translation and a single
 * rotation. An iris needs four leaves sliding apart, a feint gate a shutter
 * sliding over a fixed slab, a pendulum an arm swinging inside a fixed frame.
 * A compound obstacle owns a fixed set of bodies at the same depth, each with
 * its own closed-form motion, and presents them to the rest of the game as one
 * obstacle:
 *
 *  - collision and the reachability proof see the union of every body's boxes;
 *  - the renderer drives one mesh pair per body, so each still costs a single
 *    transform update per frame.
 *
 * Bodies are owned for the obstacle's whole life rather than drawn from the
 * factory, so a compound obstacle allocates nothing after construction.
 */

import type { CollisionVolume, ObstacleSpawnConfig, ObstacleType, RngLike } from '../types';
import { BaseObstacle, createVolume, type RenderBody } from './Obstacle';

/** One rigid piece of a compound obstacle. Filled in by its owner. */
export class ObstacleBody extends BaseObstacle {
  private readonly owner: BaseObstacle;

  constructor(owner: BaseObstacle) {
    super();
    this.owner = owner;
  }

  /** A body reports its owner's archetype; it is never scored on its own. */
  get type(): ObstacleType {
    return this.owner.type;
  }

  protected build(_config: ObstacleSpawnConfig, _rng: RngLike): void {
    // Bodies are built by their owner, never spawned directly.
  }
}

export abstract class CompoundObstacle extends BaseObstacle {
  protected readonly bodies: ObstacleBody[] = [];
  private readonly scratch: CollisionVolume[] = [];

  constructor(bodyCount: number) {
    super();
    for (let i = 0; i < bodyCount; i += 1) this.bodies.push(new ObstacleBody(this));
  }

  override reset(): void {
    for (const body of this.bodies) body.reset();
    super.reset();
  }

  override getSolidVolumes(out: CollisionVolume[], time: number, zAt?: number): number {
    const baseZ = zAt ?? this.z;
    let written = 0;
    for (const body of this.bodies) {
      const count = body.getSolidVolumes(this.scratch, time, baseZ);
      for (let i = 0; i < count; i += 1) {
        const src = this.scratch[i]!;
        let slot = out[written];
        if (slot === undefined) {
          slot = createVolume();
          out[written] = slot;
        }
        slot.ring = src.ring;
        slot.inner = src.inner;
        slot.cx = src.cx;
        slot.cy = src.cy;
        slot.cz = src.cz;
        slot.hx = src.hx;
        slot.hy = src.hy;
        slot.hz = src.hz;
        slot.rot = src.rot;
        written += 1;
      }
    }
    return written;
  }

  override get partCount(): number {
    let total = 0;
    for (const body of this.bodies) total += body.partCount;
    return total;
  }

  /** Each body moves on its own, so each is its own render body. */
  override renderBodies(out: RenderBody[]): number {
    for (let i = 0; i < this.bodies.length; i += 1) {
      const body = this.bodies[i]!;
      let slot = out[i];
      if (slot === undefined) {
        slot = { source: body, zOffset: 0 };
        out[i] = slot;
      } else {
        slot.source = body;
        slot.zOffset = 0;
      }
    }
    return this.bodies.length;
  }
}
