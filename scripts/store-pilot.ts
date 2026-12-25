/**
 * Flies the runs filmed for the store: goes for energy and power-ups like
 * `EnergyPilot`, but cuts corners as a good player does, so there are near
 * misses to see. Runs are deterministic, so a moment can be found once and
 * filmed again at any size.
 */

import { WORLD } from '../src/config/GameConfig';
import type { Game } from '../src/game/Game';
import type { InputState } from '../src/types';
import { AutopilotBot, EnergyPilot } from '../tests/helpers';

export class FilmPilot {
  private readonly line: AutopilotBot;
  private readonly keen: EnergyPilot;

  /** From `crashAt` on it flies into the wall until the shield has gone. */
  constructor(seed: number, private readonly crashAt = Infinity) {
    this.line = new AutopilotBot(seed, 0.12, 0, 0.62);
    this.keen = new EnergyPilot(seed);
  }

  input(game: Game, out: InputState): InputState {
    if (game.time >= this.crashAt && game.powers.shield) {
      const { x, y } = game.player;
      out.left = x <= 0;
      out.right = x > 0;
      out.down = y <= 0;
      out.up = y > 0;
      return out;
    }
    this.line.input(game, out);
    const next = Math.min(
      ...game.world.active
        .filter((o) => o.state === 'APPROACHING' && o.z - o.depthHalf <= WORLD.CLEAR_Z)
        .map((o) => o.zeroDistance),
    );
    const cell = game.world.energy.cells.some((c) => c.zeroDistance < next);
    return cell ? this.keen.input(game, out) : out;
  }
}
