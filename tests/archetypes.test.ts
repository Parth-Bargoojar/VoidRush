/**
 * Every archetype, one at a time.
 *
 * Each archetype's own fairness argument is checked here against its real
 * geometry, not taken on trust: what an obstacle declares as a way through must
 * actually be clear, at every moment it is declared, and the timing promises in
 * each design (the feint's recovery lead, the pendulum's swing, the serpent's
 * drift) must hold for a player using the real movement model.
 */

import { describe, expect, it } from 'vitest';
import {
  FEINT,
  IRIS,
  SERPENT,
  SLOWEST_LATERAL_SPEED,
  SPLIT,
  SPLIT_THREAD_HALF,
} from '../src/config/ArchetypeConfig';
import { DIFFICULTY } from '../src/config/DifficultyConfig';
import { GENERATION, MOVEMENT, RENDER, TIMING, WORLD } from '../src/config/GameConfig';
import { BONUS } from '../src/config/ScoreConfig';
import { Game } from '../src/game/Game';
import { createPlayer, effectiveLateralSpeed, stepPlayer } from '../src/game/Player';
import { CombinationObstacle } from '../src/obstacles/CombinationObstacle';
import { FeintGate, feintLead } from '../src/obstacles/FeintGate';
import { Iris } from '../src/obstacles/Iris';
import type { BaseObstacle, RenderBody } from '../src/obstacles/Obstacle';
import { ObstacleFactory } from '../src/obstacles/ObstacleFactory';
import { Pendulum } from '../src/obstacles/Pendulum';
import {
  validateReachability,
  type ReachabilityRequest,
} from '../src/obstacles/ReachabilityValidator';
import { SerpentTube } from '../src/obstacles/SerpentTube';
import { OPENING_BOUND } from '../src/obstacles/shapes';
import { SplitGate } from '../src/obstacles/SplitGate';
import { Rng } from '../src/utils/Random';
import type { InputState, ObstacleType } from '../src/types';
import { AutopilotBot, DT, makeGenerator, runBot } from './helpers';

/** Everything but the combination, which is built from these. */
const TYPES: ReadonlyArray<ObstacleType> = [
  'STATIC_GATE',
  'RING',
  'BULLSEYE',
  'MOVING_GATE',
  'ROTATING_RING',
  'FAN',
  'FEINT_GATE',
  'SPLIT_GATE',
  'IRIS',
  'PENDULUM',
  'SERPENT',
];

const R = WORLD.PLAYER_RADIUS;
const TW = GENERATION.TIMING_WINDOW;

/**
 * Committed instances of one archetype, as the real generator builds them
 * across the whole difficulty range. The generator is driven to its late
 * tiers by generating many, keeping a spread.
 */
function committed(type: ObstacleType, seed: number, count: number, keepEvery = 5): BaseObstacle[] {
  const { generator, factory } = makeGenerator(seed);
  generator.setTypeOverride(type);
  const kept: BaseObstacle[] = [];
  for (let i = 0; kept.length < count && i < count * keepEvery * 4; i += 1) {
    const obstacle = generator.generate();
    if (!generator.lastUsedFallback && obstacle.type === type && i % keepEvery === 0) {
      kept.push(obstacle);
    } else {
      factory.release(obstacle);
    }
  }
  return kept;
}

/** True when a player sphere centred anywhere in the opening, inset by its radius, is clear. */
function openingIsClear(
  body: BaseObstacle,
  cx: number,
  cy: number,
  hx: number,
  hy: number,
  t: number,
  zAt = 0,
  shape: 'rect' | 'circle' = 'rect',
): string {
  const ix = hx - R;
  const iy = hy - R;
  if (ix < 0 || iy < 0) return '';
  for (const u of [-1, -0.7, 0, 0.7, 1]) {
    for (const v of [-1, -0.7, 0, 0.7, 1]) {
      if (shape === 'circle' && Math.hypot(u, v) > 1) continue;
      const px = cx + u * ix;
      const py = cy + v * iy;
      const clearance = body.distanceToSolid(px, py, 0, t, zAt);
      if (clearance < R - 1e-6) {
        return `blocked at (${px.toFixed(2)}, ${py.toFixed(2)}) t=${t.toFixed(3)}: ${clearance.toFixed(3)}`;
      }
    }
  }
  return '';
}

describe('declared openings are honest', () => {
  for (const type of TYPES.filter((name) => name !== 'SERPENT')) {
    it(`${type}: every declared opening is clear whenever it is declared`, () => {
      for (const seed of [3, 17]) {
        for (const obstacle of committed(type, seed, 20)) {
          // From well before the crossing (a feint's decoy is declared early)
          // to after it, densely enough to catch a swinging pendulum. A moving
          // gate's hole may slide partly behind the fixed housing between
          // crossings, so it is held to the window it is proved for.
          const lead = type === 'MOVING_GATE' ? TW : 3;
          const tail = type === 'MOVING_GATE' ? TW : 0.5;
          for (let t = obstacle.tCross - lead; t <= obstacle.tCross + tail; t += 0.024) {
            for (const opening of obstacle.getOpenings(t)) {
              const problem = openingIsClear(
                obstacle,
                opening.cx,
                opening.cy,
                opening.hx,
                opening.hy,
                t,
                0,
                opening.shape,
              );
              expect(problem, `${type} seed ${seed}`).toBe('');
            }
          }
        }
      }
    });
  }

  it('SERPENT: the bore of every section is clear where that section meets the player', () => {
    for (const seed of [3, 17]) {
      for (const obstacle of committed('SERPENT', seed, 15)) {
        const tube = obstacle as SerpentTube;
        for (let k = 0; k < tube.sectionZ.length; k += 1) {
          const problem = openingIsClear(
            tube,
            tube.boreX[k]!,
            tube.boreY[k]!,
            tube.bore,
            tube.bore,
            tube.tCross,
            -tube.sectionZ[k]!,
            'circle',
          );
          expect(problem, `section ${k}`).toBe('');
        }
      }
    }
  });
});

describe('every archetype is proved and playable', () => {
  it('proves every committed instance passable from where the player was', () => {
    for (const type of TYPES) {
      const { generator, factory } = makeGenerator(101);
      generator.setTypeOverride(type);
      let proved = 0;
      for (let i = 0; i < 300; i += 1) {
        const obstacle = generator.generate();
        const proof = validateReachability(obstacle, obstacle.tCross, generator.lastRequest!);
        expect(proof.ok, `${type} #${i}: ${proof.reason}`).toBe(true);
        if (!generator.lastUsedFallback) proved += 1;
        factory.release(obstacle);
      }
      // Forced onto every tier, including the early ones it never appears in,
      // an archetype still mostly fits.
      expect(proved, type).toBeGreaterThan(240);
    }
  });

  it('is survived end to end by the autopilot, at the slowest and default sensitivity', () => {
    for (const type of TYPES) {
      for (const sensitivity of [MOVEMENT.SENSITIVITY_MIN, 1]) {
        const game = new Game({ seed: 515, sensitivity });
        game.world.generator.setTypeOverride(type);
        game.startRun(515);
        const result = runBot(game, new AutopilotBot(515, 0.15, 0, 0), 90);
        expect(result.crashed, `${type} at sensitivity ${sensitivity}`).toBe(false);
        expect(result.cleared, type).toBeGreaterThan(20);
      }
    }
  });

  it('builds the same world from the same seed', () => {
    for (const type of TYPES) {
      const digest = (): string => {
        const { generator, factory } = makeGenerator(8080);
        generator.setTypeOverride(type);
        const parts: string[] = [];
        for (let i = 0; i < 60; i += 1) {
          const obstacle = generator.generate();
          for (const opening of obstacle.getOpenings(obstacle.tCross)) {
            parts.push(`${opening.cx.toFixed(9)},${opening.cy.toFixed(9)},${opening.hx.toFixed(9)}`);
          }
          parts.push(String(obstacle.partCount));
          factory.release(obstacle);
        }
        return parts.join('|');
      };
      expect(digest(), type).toBe(digest());
    }
  });
});

describe('fan', () => {
  it('has straight blades: each is one beam lying along its own radius', () => {
    const counts = new Set<number>();
    for (const obstacle of committed('FAN', 9, 40, 3)) {
      const blades = obstacle.parts.filter((part) => part.spins && part.role === 'primary');
      counts.add(blades.length);
      blades.forEach((blade, i) => {
        const angle = (i / blades.length) * Math.PI * 2;
        expect(blade.ring).toBe(false);
        expect(blade.rot).toBeCloseTo(angle, 9);
        // Its centre line passes through the hub, so nothing about it steps.
        expect(blade.ox * Math.sin(angle) - blade.oy * Math.cos(angle)).toBeCloseTo(0, 9);
        // And its edge is where a straight edge would be, all the way along.
        const theta = obstacle.spinPhase + angle;
        for (const r of [4, 6, 8, 10, 12]) {
          for (const side of [-1, 1]) {
            const off = side * (blade.hy + 0.5);
            const x = Math.cos(theta) * r - Math.sin(theta) * off;
            const y = Math.sin(theta) * r + Math.cos(theta) * off;
            const clear = obstacle.distanceToSolid(x, y, 0, 0, 0);
            expect(clear).toBeLessThanOrEqual(0.5 + 1e-9);
            if (r >= 6) expect(clear).toBeCloseTo(0.5, 6);
          }
        }
      });
    }
    expect(Math.min(...counts)).toBe(3);
    expect(counts.size).toBeGreaterThan(1);
  });
});

describe('round openings', () => {
  it('are truly round: the clearance is the same at every angle', () => {
    for (const type of ['RING', 'ROTATING_RING'] as const) {
      for (const obstacle of committed(type, 12, 10, 2)) {
        const opening = obstacle.getOpenings(obstacle.tCross)[0]!;
        for (let k = 0; k < 24; k += 1) {
          const angle = (k / 24) * Math.PI * 2;
          const r = opening.hx * 0.8;
          const clear = obstacle.distanceToSolid(
            opening.cx + Math.cos(angle) * r,
            opening.cy + Math.sin(angle) * r,
            0,
            obstacle.tCross,
            0,
          );
          expect(clear, type).toBeCloseTo(opening.hx * 0.2, 6);
        }
      }
    }
  });

  it('hangs the bullseye core on struts that never cross the declared opening', () => {
    for (const obstacle of committed('BULLSEYE', 12, 30, 2)) {
      // Solid in the middle, and the band is interrupted opposite the opening.
      expect(obstacle.distanceToSolid(0, 0, 0, obstacle.tCross, 0)).toBeLessThan(0);
      const opening = obstacle.getOpenings(obstacle.tCross)[0]!;
      expect(obstacle.distanceToSolid(-opening.cx, -opening.cy, 0, obstacle.tCross, 0)).toBeLessThan(0);
    }
  });
});

describe('feint gate', () => {
  const gates = (): FeintGate[] => committed('FEINT_GATE', 21, 30, 1) as FeintGate[];

  it('closes the decoy early enough for a player who committed to it', () => {
    for (const gate of gates()) {
      const separation = Math.hypot(gate.decoyX - gate.realX, gate.decoyY - gate.realY);
      expect(gate.closeEnd).toBeCloseTo(gate.tCross - feintLead(separation), 9);

      // Sitting at rest in the decoy, the player only reacts once the shutter
      // has shut and a reaction time has passed, at the slowest setting.
      const player = createPlayer();
      player.x = gate.decoyX;
      player.y = gate.decoyY;
      const input: InputState = { up: false, down: false, left: false, right: false };
      const sensitivity = MOVEMENT.SENSITIVITY_MIN;
      const react = gate.closeEnd + FEINT.REACTION_SECONDS;
      let worst = Infinity;
      for (let t = gate.closeEnd; t <= gate.tCross + TW; t += DT) {
        const moving = t >= react;
        const ex = gate.realX - player.x;
        const ey = gate.realY - player.y;
        input.left = moving && ex < -0.1;
        input.right = moving && ex > 0.1;
        input.down = moving && ey < -0.1;
        input.up = moving && ey > 0.1;
        stepPlayer(player, input, DT, sensitivity);
        if (t >= gate.tCross - TW) {
          worst = Math.min(worst, gate.distanceToSolid(player.x, player.y, 0, t, 0));
        }
      }
      expect(worst, 'recovered player clips the real hole').toBeGreaterThanOrEqual(R);
    }
  });

  it('really shuts the decoy, and only after looking open', () => {
    for (const gate of gates()) {
      // Open, and declared, before the shutter moves.
      expect(gate.getOpenings(gate.closeStart - 0.05)).toHaveLength(2);
      expect(gate.distanceToSolid(gate.decoyX, gate.decoyY, 0, gate.closeStart - 0.05, 0)).toBeGreaterThan(R);
      // Solid once it has shut, all the way to the crossing.
      for (const t of [gate.closeEnd, (gate.closeEnd + gate.tCross) / 2, gate.tCross]) {
        expect(gate.getOpenings(t)).toHaveLength(1);
        expect(gate.distanceToSolid(gate.decoyX, gate.decoyY, 0, t, 0)).toBeLessThan(0);
      }
    }
  });

  it('never proves the decoy', () => {
    const { generator, factory } = makeGenerator(21);
    generator.setTypeOverride('FEINT_GATE');
    for (let i = 0; i < 200; i += 1) {
      const gate = generator.generate();
      const proof = validateReachability(gate, gate.tCross, generator.lastRequest!);
      if (gate instanceof FeintGate) {
        expect(proof.exitX).toBe(gate.realX);
        expect(proof.exitY).toBe(gate.realY);
      }
      factory.release(gate);
    }
  });
});

describe('split gate', () => {
  it('makes the thread slot passable but tighter than anything the generator demands', () => {
    expect(SPLIT_THREAD_HALF).toBeLessThan(R + DIFFICULTY.REACH_MARGIN_END);
    for (const obstacle of committed('SPLIT_GATE', 33, 30, 1)) {
      const gate = obstacle as SplitGate;
      expect(gate.hasThread).toBe(true);
      const clearance = gate.distanceToSolid(gate.threadX, gate.threadY, 0, gate.tCross, 0);
      expect(clearance).toBeGreaterThanOrEqual(R + SPLIT.THREAD_CLEARANCE - 1e-9);
      expect(gate.bonusAt(gate.threadX, gate.threadY)).toBe(true);
      expect(gate.bonusAt(gate.safeX, gate.safeY)).toBe(false);
    }
  });

  it('proves the safe hole and plans the next obstacle from both ways through', () => {
    const { generator, factory } = makeGenerator(33);
    generator.setTypeOverride('SPLIT_GATE');
    let chained = 0;
    for (let i = 0; i < 200; i += 1) {
      const gate = generator.generate();
      const request = generator.lastRequest!;
      if ((request.prevSlackX ?? 0) > 0 || (request.prevSlackY ?? 0) > 0) chained += 1;
      const proof = validateReachability(gate, gate.tCross, request);
      expect(proof.ok).toBe(true);
      if (gate instanceof SplitGate && gate.hasThread && !generator.lastUsedFallback) {
        expect(proof.exitX).toBe(gate.safeX);
        expect(proof.exitY).toBe(gate.safeY);
        // The region covers both holes.
        for (const [x, y] of [
          [gate.safeX, gate.safeY],
          [gate.threadX, gate.threadY],
        ] as const) {
          expect(Math.abs(x - proof.regionX)).toBeLessThanOrEqual(proof.slackX + 1e-9);
          expect(Math.abs(y - proof.regionY)).toBeLessThanOrEqual(proof.slackY + 1e-9);
        }
      }
      factory.release(gate);
    }
    expect(chained).toBeGreaterThan(150);
  });

  it('pays the thread bonus only to a player who threads the slot', () => {
    // The slot is deliberately never proved reachable, so instead of steering
    // for it the player is held on its centre line; this tests the scoring
    // pipeline, not a bot's skill.
    const play = (threading: boolean) => {
      const game = new Game({ seed: 4040 });
      let bonuses = 0;
      let points = 0;
      game.setHooks({
        onBonus: (label, value) => {
          expect(label).toBe(BONUS.THREAD_LABEL);
          bonuses += 1;
          points += value;
        },
      });
      game.world.generator.setTypeOverride('SPLIT_GATE');
      game.startRun(4040);
      const bot = new AutopilotBot(4040, 0.15, 0, 0);
      const input: InputState = { up: false, down: false, left: false, right: false };
      let threads = 0;
      for (let i = 0; i < Math.round(30 / DT); i += 1) {
        bot.input(game, input);
        if (threading) {
          let next: SplitGate | null = null;
          for (const obstacle of game.world.active) {
            if (obstacle.state !== 'APPROACHING' || !(obstacle instanceof SplitGate)) continue;
            if (obstacle.z - obstacle.depthHalf > WORLD.CLEAR_Z) continue;
            if (next === null || obstacle.zeroDistance < next.zeroDistance) next = obstacle;
          }
          if (next?.hasThread) {
            const player = game.player;
            player.x = player.prevX = next.threadX;
            player.y = player.prevY = next.threadY;
            player.vx = 0;
            player.vy = 0;
            input.up = input.down = input.left = input.right = false;
          }
        }
        game.step(DT, input);
        for (let e = 0; e < game.world.eventCountThisStep; e += 1) {
          const event = game.world.eventAt(e);
          if (event.kind === 'CLEAR' && event.type === 'SPLIT_GATE') threads += 1;
        }
        if (game.phase !== 'FLYING') break;
      }
      return { bonuses, points, threads, crashed: game.phase !== 'FLYING' };
    };

    const safe = play(false);
    expect(safe.crashed).toBe(false);
    expect(safe.threads).toBeGreaterThan(5);
    expect(safe.bonuses).toBe(0);

    const threaded = play(true);
    expect(threaded.crashed).toBe(false);
    expect(threaded.threads).toBeGreaterThan(5);
    // Every split gate threaded, and paid exactly once.
    expect(threaded.bonuses).toBe(threaded.threads);
    expect(threaded.points).toBeGreaterThanOrEqual(threaded.bonuses * BONUS.THREAD_REWARD);
  });
});

describe('iris', () => {
  it('keeps its hole inside the opening bound and its leaves at a followable speed', () => {
    for (const obstacle of committed('IRIS', 44, 30, 1)) {
      const iris = obstacle as Iris;
      expect(iris.amplitude).toBeGreaterThanOrEqual(IRIS.MIN_AMPLITUDE);
      const widest = iris.baseHalf + iris.amplitude;
      expect(Math.abs(iris.holeX) + widest).toBeLessThanOrEqual(OPENING_BOUND + 1e-9);
      expect(Math.abs(iris.holeY) + widest).toBeLessThanOrEqual(OPENING_BOUND + 1e-9);
      const edgeSpeed = 2 * Math.PI * iris.frequency * iris.amplitude;
      expect(edgeSpeed).toBeLessThanOrEqual(SLOWEST_LATERAL_SPEED);
    }
  });

  it('really breathes: the hole changes size on both axes', () => {
    for (const obstacle of committed('IRIS', 44, 20, 1)) {
      const sizes = [0, 0.25, 0.5, 0.75].map((f) => {
        const t = obstacle.tCross + f / (obstacle as Iris).frequency;
        return obstacle.getOpenings(t)[0]!;
      });
      const spreadX = Math.max(...sizes.map((o) => o.hx)) - Math.min(...sizes.map((o) => o.hx));
      const spreadY = Math.max(...sizes.map((o) => o.hy)) - Math.min(...sizes.map((o) => o.hy));
      expect(spreadX).toBeGreaterThan(0.5);
      expect(spreadY).toBeGreaterThan(0.5);
    }
  });
});

describe('pendulum', () => {
  it('declares the same free half across the whole crossing window', () => {
    for (const obstacle of committed('PENDULUM', 55, 30, 1)) {
      const pendulum = obstacle as Pendulum;
      const at = pendulum.getOpenings(pendulum.tCross)[0]!;
      expect(at.cx).toBeCloseTo(pendulum.plannedX, 9);
      expect(at.cy).toBeCloseTo(pendulum.plannedY, 9);
      for (let t = pendulum.tCross - TW; t <= pendulum.tCross + TW; t += TIMING.FIXED_DT) {
        const opening = pendulum.getOpenings(t)[0];
        expect(opening, `no free half at ${t}`).toBeDefined();
        expect(opening!.cx).toBe(at.cx);
        expect(opening!.cy).toBe(at.cy);
      }
    }
  });

  it('swings the bob through both halves of the window', () => {
    for (const obstacle of committed('PENDULUM', 55, 20, 1)) {
      const pendulum = obstacle as Pendulum;
      const sides = new Set<string>();
      for (let t = pendulum.tCross - 3; t <= pendulum.tCross; t += 0.02) {
        const opening = pendulum.getOpenings(t)[0];
        if (opening) sides.add(`${opening.cx},${opening.cy}`);
      }
      expect(sides.size).toBe(2);
    }
  });
});

describe('serpent', () => {
  it('drifts its bore so far that no straight line passes through it', () => {
    for (const obstacle of committed('SERPENT', 66, 20)) {
      const tube = obstacle as SerpentTube;
      const dx = Math.abs(tube.exitX - tube.boreX[0]!);
      const dy = Math.abs(tube.exitY - tube.boreY[0]!);
      // A straight line fits through mouth and exit only if, on both axes, the
      // two bores leave a common band at least one player wide.
      const lineFits = dx <= 2 * (tube.bore - R) && dy <= 2 * (tube.bore - R);
      expect(lineFits).toBe(false);
      // And the drift is something the slowest setting can follow.
      const seconds = (tube.exitTCross - tube.entryTCross);
      expect(Math.hypot(dx, dy) / seconds).toBeLessThan(SLOWEST_LATERAL_SPEED);
    }
  });

  it('is anchored by its mouth and pushes the next obstacle back by its length', () => {
    const { generator, factory } = makeGenerator(66);
    generator.setTypeOverride('SERPENT');
    let previous: BaseObstacle | null = null;
    for (let i = 0; i < 80; i += 1) {
      const obstacle = generator.generate();
      if (previous instanceof SerpentTube && previous.fitted) {
        const tail = previous.zeroDistance + previous.trailingLength + SERPENT.SECTION_DEPTH_HALF;
        const front = obstacle.zeroDistance - (obstacle instanceof SerpentTube ? SERPENT.SECTION_DEPTH_HALF : obstacle.depthHalf);
        expect(front, 'next body overlaps the tube').toBeGreaterThan(tail);
        expect(previous.sectionZ[0]).toBeCloseTo(0, 12);
      }
      if (previous) factory.release(previous);
      previous = obstacle;
    }
  });

  it('rejects a bore no pilot could follow', () => {
    // Planned for a crawl, each section's bore jumps further than the bore is
    // wide, so neighbouring sections share no way through at the real speed.
    const factory = new ObstacleFactory();
    const tube = factory.acquire('SERPENT') as SerpentTube;
    tube.spawn(
      {
        id: 1,
        z: 0,
        tCross: 40,
        targetX: 0,
        targetY: 0,
        openingHalf: 3,
        difficulty: 1,
        // About 5.8 units of drift per section, against a bore 5.4 wide.
        speed: 4.5,
      },
      new Rng(1),
    );
    expect(tube.fitted).toBe(true);
    expect(Math.hypot(tube.boreX[2]! - tube.boreX[1]!, tube.boreY[2]! - tube.boreY[1]!)).toBeGreaterThan(
      2 * tube.bore,
    );
    const request: ReachabilityRequest = {
      prevX: 0,
      prevY: 0,
      prevTCross: 30,
      lateralSpeed: effectiveLateralSpeed(1),
      tau: MOVEMENT.TAU,
      reachMargin: DIFFICULTY.REACH_MARGIN_END,
    };
    const proof = validateReachability(tube, tube.tCross, request);
    expect(proof.ok).toBe(false);
    expect(proof.reason).toBe('pilot-could-not-follow-bore');
  });

  it('plans the next obstacle from where the pilot really left the tube', () => {
    const { generator, factory } = makeGenerator(66);
    generator.setTypeOverride('SERPENT');
    for (let i = 0; i < 120; i += 1) {
      const obstacle = generator.generate();
      const proof = validateReachability(obstacle, obstacle.tCross, generator.lastRequest!);
      if (obstacle instanceof SerpentTube && !generator.lastUsedFallback) {
        expect(proof.exitTCross).toBeGreaterThan(obstacle.exitTCross);
        expect(proof.slackX).toBeLessThan(obstacle.bore - R);
        expect(proof.slackY).toBeLessThan(obstacle.bore - R);
      }
      factory.release(obstacle);
    }
  });
});

describe('exit regions with slack', () => {
  const required = R + DIFFICULTY.REACH_MARGIN_END;
  const gate = (halfX: number): BaseObstacle => {
    const obstacle = new ObstacleFactory().acquire('STATIC_GATE');
    obstacle.spawn(
      {
        id: 1,
        z: 0,
        tCross: 10,
        targetX: 0,
        targetY: 0,
        openingHalf: required,
        openingHalfX: halfX,
        openingHalfY: required,
        difficulty: 1,
        speed: 50,
      },
      new Rng(1),
    );
    return obstacle;
  };
  // No time to move at all: only the opening's own width can cover the region.
  const request: ReachabilityRequest = {
    prevX: 0,
    prevY: 0,
    prevTCross: 10 - GENERATION.REACH_TAU_CHARGE * MOVEMENT.TAU,
    lateralSpeed: effectiveLateralSpeed(1),
    tau: MOVEMENT.TAU,
    reachMargin: DIFFICULTY.REACH_MARGIN_END,
    prevSlackX: 2,
    prevSlackY: 0,
  };

  it('builds a rectangular safe gate when asked for one', () => {
    const opening = gate(required + 2).getOpenings(10)[0]!;
    expect(opening.hx).toBeCloseTo(required + 2, 9);
    expect(opening.hy).toBeCloseTo(required, 9);
  });

  it('credits exactly the opening width beyond what the player needs', () => {
    expect(validateReachability(gate(required + 2), 10, request).ok).toBe(true);
    const short = validateReachability(gate(required + 1.9), 10, request);
    expect(short.ok).toBe(false);
    expect(short.reason).toBe('unreachable');
  });

  it('is exactly the old check when there is no slack', () => {
    const point = { ...request, prevSlackX: 0 };
    expect(validateReachability(gate(required), 10, point).ok).toBe(true);
  });

  it('keeps the fallback provable after a split gate', () => {
    let checked = 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      const { generator, factory } = makeGenerator(seed);
      generator.setTypeOverride('SPLIT_GATE');
      factory.release(generator.generate());
      if (generator.lastUsedFallback) continue;
      // Leave no time to move at all: only a fallback wide enough to cover
      // both holes of the split gate can be proved.
      generator.setLateralSpeed(1e-6);
      generator.setTypeOverride('STATIC_GATE');
      const fallback = generator.generate();
      const request = generator.lastRequest!;
      expect((request.prevSlackX ?? 0) + (request.prevSlackY ?? 0)).toBeGreaterThan(0);
      expect(generator.lastUsedFallback).toBe(true);
      const proof = validateReachability(fallback, fallback.tCross, request);
      expect(proof.ok, proof.reason).toBe(true);
      factory.release(fallback);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe('render budget', () => {
  it('fits every body of every archetype in one instance buffer', () => {
    for (const type of TYPES) {
      for (const seed of [1, 2]) {
        for (const obstacle of committed(type, seed, 30, 3)) {
          const bodies: RenderBody[] = [];
          const count = obstacle.renderBodies(bodies);
          for (let i = 0; i < count; i += 1) {
            expect(bodies[i]!.source.parts.length, type).toBeLessThanOrEqual(
              RENDER.OBSTACLE_INSTANCE_CAPACITY,
            );
          }
        }
      }
    }
  });
});

describe('combinations with multi-body members', () => {
  it('renders every body of every layer at its layer offset', () => {
    const factory = new ObstacleFactory();
    let found = false;
    for (let seed = 1; seed <= 200 && !found; seed += 1) {
      const combo = factory.acquire('COMBINATION') as CombinationObstacle;
      combo.spawn(
        {
          id: 1,
          z: 0,
          tCross: 50,
          targetX: 0,
          targetY: 0,
          openingHalf: 3,
          difficulty: 0.8,
          speed: 50,
        },
        new Rng(seed),
      );
      if (combo.layers.some((layer) => layer.obstacle instanceof Iris)) {
        found = true;
        const out: RenderBody[] = [];
        const count = combo.renderBodies(out);
        const expected: Array<{ source: BaseObstacle; zOffset: number }> = [];
        for (const layer of combo.layers) {
          const own: RenderBody[] = [];
          const n = layer.obstacle.renderBodies(own);
          for (let i = 0; i < n; i += 1) {
            expected.push({ source: own[i]!.source, zOffset: layer.zOffset + own[i]!.zOffset });
          }
        }
        expect(count).toBe(expected.length);
        expect(count).toBeGreaterThan(combo.layers.length);
        for (let i = 0; i < count; i += 1) {
          expect(out[i]!.source).toBe(expected[i]!.source);
          expect(out[i]!.zOffset).toBe(expected[i]!.zOffset);
        }
      }
      factory.release(combo);
    }
    expect(found).toBe(true);
  });
});
