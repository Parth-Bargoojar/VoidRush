/**
 * VOIDRUSH — geometry templates.
 *
 * Four templates make up the whole world, each drawn many times by instancing:
 *
 *  - a bevelled box and a bevelled ring, the two solids obstacles are built of;
 *  - one segment of tunnel hull with its ribs, light ring, rails and pipes;
 *  - a bevelled box standing on the hull, for machinery.
 *
 * Vertices hold signs and offsets rather than positions. The vertex shaders
 * apply the instance's size, so a bevel is the same width on a thin blade as on
 * a wide plate. The camera always looks down the tunnel, so faces that can only
 * be seen from behind are left out.
 */

import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
} from 'three';
import { WORLD } from '../config/GameConfig';
import { TUNNEL } from '../config/TunnelConfig';

const TAU = Math.PI * 2;

/** Collects quads into flat attribute arrays. */
class MeshBuilder {
  private readonly arrays = new Map<string, { size: number; data: number[] }>();
  private readonly index: number[] = [];
  private vertices = 0;

  vertex(attributes: Readonly<Record<string, readonly number[]>>): number {
    for (const [name, values] of Object.entries(attributes)) {
      let entry = this.arrays.get(name);
      if (!entry) {
        entry = { size: values.length, data: [] };
        this.arrays.set(name, entry);
      }
      entry.data.push(...values);
    }
    this.vertices += 1;
    return this.vertices - 1;
  }

  /** Four corners in order around the face. */
  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, a, c, d);
  }

  triangle(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    for (const [name, { size, data }] of this.arrays) {
      geometry.setAttribute(name, new Float32BufferAttribute(data, size));
    }
    geometry.setIndex(this.index);
    return geometry;
  }
}

/* ------------------------------------------------------------------ *
 * Obstacles
 * ------------------------------------------------------------------ */

/**
 * A box with bevelled edges, minus its back. `position` holds the corner's
 * signs and `aInset` which axes are pulled in by the bevel width.
 */
function buildBevelBox(): BufferGeometry {
  const mesh = new MeshBuilder();
  type Vec = readonly [number, number, number];
  const corner = (sign: Vec, inset: Vec, normal: Vec): number =>
    mesh.vertex({ position: sign, aInset: inset, normal });

  // Front.
  const front: Vec = [0, 0, 1];
  mesh.quad(
    corner([-1, -1, 1], [1, 1, 0], front),
    corner([1, -1, 1], [1, 1, 0], front),
    corner([1, 1, 1], [1, 1, 0], front),
    corner([-1, 1, 1], [1, 1, 0], front),
  );

  const h = Math.SQRT1_2;
  const t = 1 / Math.sqrt(3);
  // Sides, and the bevel between each side and the front.
  const sides: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  for (const [nx, ny] of sides) {
    // The side's direction along its own length, turning anticlockwise.
    const ax = -ny;
    const ay = nx;
    const along: Vec = [Math.abs(ax), Math.abs(ay), 0];
    const across: Vec = [Math.abs(nx), Math.abs(ny), 0];
    const at = (end: number, z: number, inset: Vec, normal: Vec): number =>
      corner([nx + ax * end, ny + ay * end, z], inset, normal);

    const side: Vec = [nx, ny, 0];
    const sideInset: Vec = [along[0], along[1], 1];
    const sideBack: Vec = [along[0], along[1], 0];
    mesh.quad(
      at(-1, -1, sideBack, side),
      at(1, -1, sideBack, side),
      at(1, 1, sideInset, side),
      at(-1, 1, sideInset, side),
    );
    const bevel: Vec = [nx * h, ny * h, h];
    const frontInset: Vec = [1, 1, 0];
    mesh.quad(
      at(-1, 1, sideInset, bevel),
      at(1, 1, sideInset, bevel),
      at(1, 1, frontInset, bevel),
      at(-1, 1, frontInset, bevel),
    );

    // The edge between this side and the next, and the corner above it.
    const cx = nx + ax;
    const cy = ny + ay;
    const edge: Vec = [cx * h, cy * h, 0];
    const nextInset: Vec = [across[0], across[1], 1];
    const nextBack: Vec = [across[0], across[1], 0];
    mesh.quad(
      corner([cx, cy, -1], sideBack, edge),
      corner([cx, cy, -1], nextBack, edge),
      corner([cx, cy, 1], nextInset, edge),
      corner([cx, cy, 1], sideInset, edge),
    );
    const tip: Vec = [cx * t, cy * t, t];
    mesh.triangle(
      corner([cx, cy, 1], sideInset, tip),
      corner([cx, cy, 1], nextInset, tip),
      corner([cx, cy, 1], frontInset, tip),
    );
  }
  return mesh.build();
}

const RING_SEGMENTS = 80;

/**
 * A ring with bevelled front edges, minus its back. `position` holds
 * (angle, 0 inner / 1 outer, z sign); `aInset` pulls in (radius, z) by the
 * bevel width; `normal` is (radial, 0, z).
 */
function buildBevelRing(): BufferGeometry {
  const mesh = new MeshBuilder();
  const h = Math.SQRT1_2;
  type Edge = readonly [side: number, z: number, insetR: number, insetZ: number];
  const strips: ReadonlyArray<readonly [Edge, Edge, number, number]> = [
    // Bore, inner bevel, face, outer bevel, rim.
    [[0, -1, 0, 0], [0, 1, 0, 1], -1, 0],
    [[0, 1, 0, 1], [0, 1, 1, 0], -h, h],
    [[0, 1, 1, 0], [1, 1, 1, 0], 0, 1],
    [[1, 1, 1, 0], [1, 1, 0, 1], h, h],
    [[1, 1, 0, 1], [1, -1, 0, 0], 1, 0],
  ];
  for (const [from, to, nr, nz] of strips) {
    let previous: readonly [number, number] | null = null;
    for (let i = 0; i <= RING_SEGMENTS; i += 1) {
      const angle = (i / RING_SEGMENTS) * TAU;
      const make = (edge: Edge): number =>
        mesh.vertex({
          position: [angle, edge[0], edge[1]],
          aInset: [edge[2], edge[3], 0],
          normal: [nr, 0, nz],
        });
      const current: readonly [number, number] = [make(from), make(to)];
      if (previous) mesh.quad(previous[0], previous[1], current[1], current[0]);
      previous = current;
    }
  }
  return mesh.build();
}

/* ------------------------------------------------------------------ *
 * Tunnel
 * ------------------------------------------------------------------ */

/** Which surface of the hull a vertex belongs to. Read by the tunnel shader. */
export const HULL_PART = Object.freeze({
  SHELL: 0,
  RIB: 1,
  COLLAR: 2,
  RING_LIGHT: 3,
  RAIL: 4,
  STRIP_LIGHT: 5,
  PIPE: 6,
});

/** Texture scale on the hull, in world units per tile. A run wraps on whole tiles. */
export const HULL_TILE = 24;
const HULL_AROUND = HULL_TILE * 5;

const HULL_SIDES = 96;
/** Lengthwise steps per segment: enough for the breath's long wave to stay smooth. */
const HULL_STEPS = 9;

/** A point of a profile: (offset, height above the hull). */
type Profile = ReadonlyArray<readonly [offset: number, height: number, part: number]>;

/**
 * One tunnel segment. `position` is (angle, height inward of the hull, distance
 * along the segment); `aArc` offsets the angle by a length, so a rail keeps its
 * width as the wall breathes; `normal` is (round the ring, inward, along).
 */
function buildHullSegment(): BufferGeometry {
  const mesh = new MeshBuilder();
  const length = WORLD.SEGMENT_LENGTH;
  const point = (
    angle: number,
    arc: number,
    height: number,
    along: number,
    normal: readonly [number, number, number],
    u: number,
    v: number,
    part: number,
  ): number =>
    mesh.vertex({ position: [angle, height, along], aArc: [arc], normal, uv: [u, v], aPart: [part] });

  // The shell. A whole number of texture tiles fits round the ring.
  for (let j = 0; j < HULL_STEPS; j += 1) {
    const v0 = (j / HULL_STEPS) * length;
    const v1 = ((j + 1) / HULL_STEPS) * length;
    for (let i = 0; i < HULL_SIDES; i += 1) {
      const a0 = (i / HULL_SIDES) * TAU;
      const a1 = ((i + 1) / HULL_SIDES) * TAU;
      const u = (a: number): number => (a / TAU) * HULL_AROUND;
      const n = [0, 1, 0] as const;
      mesh.quad(
        point(a0, 0, 0, v0, n, u(a0), 0, HULL_PART.SHELL),
        point(a0, 0, 0, v1, n, u(a0), 0, HULL_PART.SHELL),
        point(a1, 0, 0, v1, n, u(a1), 0, HULL_PART.SHELL),
        point(a1, 0, 0, v0, n, u(a1), 0, HULL_PART.SHELL),
      );
    }
  }

  // Hoops: a profile along the tube, swept round it.
  const hoop = (centre: number, profile: Profile): void => {
    for (let k = 0; k + 1 < profile.length; k += 1) {
      const [o0, h0, part] = profile[k]!;
      const [o1, h1] = profile[k + 1]!;
      const size = Math.hypot(o1 - o0, h1 - h0);
      const n = [0, (o1 - o0) / size, -(h1 - h0) / size] as const;
      for (let i = 0; i < HULL_SIDES; i += 1) {
        const a0 = (i / HULL_SIDES) * TAU;
        const a1 = ((i + 1) / HULL_SIDES) * TAU;
        const u0 = (a0 / TAU) * HULL_AROUND;
        const u1 = (a1 / TAU) * HULL_AROUND;
        mesh.quad(
          point(a0, 0, h0, centre + o0, n, u0, 0, part),
          point(a0, 0, h1, centre + o1, n, u0, 0, part),
          point(a1, 0, h1, centre + o1, n, u1, 0, part),
          point(a1, 0, h0, centre + o0, n, u1, 0, part),
        );
      }
    }
  };
  const rib = TUNNEL.RIB_HEIGHT;
  const ribProfile: Profile = [
    [-1, 0, HULL_PART.RIB],
    [-0.75, rib * 0.62, HULL_PART.RIB],
    [-0.45, rib, HULL_PART.RIB],
    [0.45, rib, HULL_PART.RIB],
    [1, 0, HULL_PART.RIB],
  ];
  const collar = TUNNEL.COLLAR_HEIGHT;
  // The light's face leans toward the approaching player.
  const collarProfile: Profile = [
    [-1.8, 0, HULL_PART.COLLAR],
    [-1.5, collar * 0.42, HULL_PART.COLLAR],
    [-0.95, collar * 0.5, HULL_PART.RING_LIGHT],
    [-0.35, collar * 0.86, HULL_PART.COLLAR],
    [-0.15, collar, HULL_PART.COLLAR],
    [0.9, collar, HULL_PART.COLLAR],
    [1.8, 0, HULL_PART.COLLAR],
  ];
  for (let s = TUNNEL.RIB_PITCH / 2; s < length; s += TUNNEL.RIB_PITCH) {
    hoop(s, Math.abs(s - TUNNEL.LIGHT_PHASE) < 1e-6 ? collarProfile : ribProfile);
  }

  // Runs: a profile round the ring, extruded along the tube.
  const run = (angle: number, profile: Profile): void => {
    for (let k = 0; k + 1 < profile.length; k += 1) {
      const [o0, h0, part] = profile[k]!;
      const [o1, h1] = profile[k + 1]!;
      const size = Math.hypot(o1 - o0, h1 - h0);
      const n = [-(h1 - h0) / size, (o1 - o0) / size, 0] as const;
      for (let j = 0; j < HULL_STEPS; j += 1) {
        const v0 = (j / HULL_STEPS) * length;
        const v1 = ((j + 1) / HULL_STEPS) * length;
        mesh.quad(
          point(angle, o0, h0, v0, n, o0, 0, part),
          point(angle, o0, h0, v1, n, o0, 0, part),
          point(angle, o1, h1, v1, n, o1, 0, part),
          point(angle, o1, h1, v0, n, o1, 0, part),
        );
      }
    }
  };
  const rail = TUNNEL.RAIL_HEIGHT;
  const railProfile: Profile = [
    [-1.3, 0, HULL_PART.RAIL],
    [-1.05, rail, HULL_PART.RAIL],
    [-0.42, rail, HULL_PART.RAIL],
    [-0.3, rail * 0.7, HULL_PART.STRIP_LIGHT],
    [0.3, rail * 0.7, HULL_PART.RAIL],
    [0.42, rail, HULL_PART.RAIL],
    [1.05, rail, HULL_PART.RAIL],
    [1.3, 0, HULL_PART.RAIL],
  ];
  const pipe = (centre: number, radius: number): Profile => {
    const steps = 8;
    const points: Array<readonly [number, number, number]> = [];
    for (let i = 0; i <= steps; i += 1) {
      const a = Math.PI * (1.08 - (i / steps) * 1.16);
      points.push([
        centre + Math.cos(a) * radius,
        TUNNEL.PIPE_HEIGHT - radius + Math.sin(a) * radius,
        HULL_PART.PIPE,
      ]);
    }
    return points;
  };
  for (let i = 0; i < 4; i += 1) {
    run(Math.PI / 4 + (i * Math.PI) / 2, railProfile);
    run((i * Math.PI) / 2, pipe(-0.78, 0.42));
    run((i * Math.PI) / 2, pipe(0.32, 0.3));
    run((i * Math.PI) / 2, pipe(1.02, 0.24));
  }
  return mesh.build();
}

/** A tall eight-sided gem, flat shaded, for the energy cells. */
function buildGem(): BufferGeometry {
  const mesh = new MeshBuilder();
  const waist = 0.62;
  for (const tip of [1, -1]) {
    for (let i = 0; i < 4; i += 1) {
      const a = (i * TAU) / 4;
      const b = ((i + 1) * TAU) / 4;
      const mid = (a + b) / 2;
      // The face leans by how much narrower the waist's flat is than the height.
      const flat = waist * Math.cos(TAU / 8);
      const size = Math.hypot(1, flat);
      const normal = [Math.cos(mid) / size, (tip * flat) / size, Math.sin(mid) / size];
      const corner = (angle: number): number =>
        mesh.vertex({ position: [Math.cos(angle) * waist, 0, Math.sin(angle) * waist], normal });
      const top = mesh.vertex({ position: [0, tip, 0], normal });
      if (tip > 0) mesh.triangle(top, corner(b), corner(a));
      else mesh.triangle(top, corner(a), corner(b));
    }
  }
  return mesh.build();
}

/** A plain quad, for the dust streaks. `position` is (across, unused, along). */
function buildStreak(): BufferGeometry {
  const mesh = new MeshBuilder();
  mesh.quad(
    mesh.vertex({ position: [-1, 0, 0] }),
    mesh.vertex({ position: [1, 0, 0] }),
    mesh.vertex({ position: [1, 0, 1] }),
    mesh.vertex({ position: [-1, 0, 1] }),
  );
  return mesh.build();
}

export const BEVEL_BOX = buildBevelBox();
export const BEVEL_RING = buildBevelRing();
export const HULL_SEGMENT = buildHullSegment();
export const STREAK = buildStreak();
export const GEM = buildGem();

/**
 * An instanced copy of a template. Vertex data is shared with the template;
 * only the named per-instance attributes are new.
 */
export function instanced(
  template: BufferGeometry,
  capacity: number,
  attributes: Readonly<Record<string, number>>,
): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(template.getIndex());
  for (const [name, attribute] of Object.entries(template.attributes)) {
    geometry.setAttribute(name, attribute);
  }
  for (const [name, size] of Object.entries(attributes)) {
    geometry.setAttribute(
      name,
      new InstancedBufferAttribute(new Float32Array(capacity * size), size),
    );
  }
  geometry.instanceCount = 0;
  return geometry;
}

export function disposeGeometries(): void {
  for (const geometry of [BEVEL_BOX, BEVEL_RING, HULL_SEGMENT, STREAK, GEM]) geometry.dispose();
}
