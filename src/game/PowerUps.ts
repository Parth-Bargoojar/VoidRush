/**
 * TURBINE RUSH — the power-ups in force during a run.
 *
 * All clocks here run on the player's time, not the world's, so slow motion
 * does not stretch itself or anything else.
 */

import { POWER, type PowerKind } from '../config/PowerConfig';
import { damp } from '../utils/MathUtils';

export class PowerUps {
  /** Held until a crash uses it up. */
  shield = false;
  private magnetLeft = 0;
  private slowLeft = 0;
  private breakLeft = 0;
  /** Obstacles that may still be smashed for free after a break. */
  private graceLeft = 0;
  /** How fast the world's clock runs: 1 is normal. */
  private worldRate = 1;

  reset(): void {
    this.shield = false;
    this.magnetLeft = 0;
    this.slowLeft = 0;
    this.breakLeft = 0;
    this.graceLeft = 0;
    this.worldRate = 1;
  }

  start(kind: PowerKind): void {
    if (kind === 'SHIELD') this.shield = true;
    else if (kind === 'MAGNET') this.magnetLeft = POWER.MAGNET_SECONDS;
    else this.slowLeft = POWER.SLOW_SECONDS;
  }

  /** Runs the clocks. Returns the timed power-up that ended in this step, if any. */
  tick(dt: number): PowerKind | null {
    const hadMagnet = this.magnetLeft > 0;
    const hadSlow = this.slowLeft > 0;
    this.magnetLeft = Math.max(0, this.magnetLeft - dt);
    this.slowLeft = Math.max(0, this.slowLeft - dt);
    this.breakLeft = Math.max(0, this.breakLeft - dt);

    const target = this.breakLeft > 0 ? POWER.BREAK_RATE : this.slowLeft > 0 ? POWER.SLOW_RATE : 1;
    if (this.worldRate !== target) {
      const tau = target < this.worldRate ? POWER.RATE_IN_TAU : POWER.RATE_OUT_TAU;
      this.worldRate = damp(this.worldRate, target, tau, dt);
      // Exactly 1 again, so a run without slow motion steps as it always has.
      if (Math.abs(this.worldRate - target) < 2e-3) this.worldRate = target;
    }
    if (hadSlow && this.slowLeft === 0) return 'SLOW';
    return hadMagnet && this.magnetLeft === 0 ? 'MAGNET' : null;
  }

  /**
   * A crash is about to happen. True when it is survived: `BROKE` as the shield
   * goes, `GRACE` in the moment after.
   */
  absorb(): 'BROKE' | 'GRACE' | null {
    if (this.graceLeft > 0) {
      this.graceLeft -= 1;
      return 'GRACE';
    }
    if (!this.shield) return null;
    this.shield = false;
    this.breakLeft = POWER.BREAK_SECONDS;
    this.graceLeft = POWER.GRACE_SMASHES;
    this.worldRate = Math.min(this.worldRate, POWER.BREAK_RATE);
    return 'BROKE';
  }

  /** An obstacle was flown through cleanly: the ship is back on course. */
  cleared(): void {
    this.graceLeft = 0;
  }

  get rate(): number {
    return this.worldRate;
  }

  get hasMagnet(): boolean {
    return this.magnetLeft > 0;
  }

  /** What is left of each timed power-up, from 1 down to 0. */
  get magnet(): number {
    return this.magnetLeft / POWER.MAGNET_SECONDS;
  }

  get slow(): number {
    return this.slowLeft / POWER.SLOW_SECONDS;
  }
}
