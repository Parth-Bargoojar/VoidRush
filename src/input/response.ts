/**
 * VOIDRUSH — response shaping shared by the analog touch and tilt controls.
 */

import { clamp } from '../utils/MathUtils';

/**
 * The "expo" curve used by radio-control transmitters: a blend of linear and
 * cubic. Unlike a plain power curve it has a real slope at zero, so the ship
 * answers as soon as the dead zone is left, yet stays finer near centre than at
 * the edge. `t` is a magnitude in [0, 1]; so is the result.
 */
export function expoCurve(t: number, amount: number): number {
  if (!(t > 0)) return 0;
  const x = Math.min(t, 1);
  const e = clamp(amount, 0, 1);
  return x * (1 - e + e * x * x);
}

/**
 * Takes `share` of the larger axis off the smaller one, then restores the
 * vector's length. Nearly straight pushes become exactly straight, a true
 * diagonal stays a true diagonal, and nothing jumps in between.
 */
export function assistAxes(out: { x: number; y: number }, share: number): void {
  const ax = Math.abs(out.x);
  const ay = Math.abs(out.y);
  const length = Math.hypot(ax, ay);
  if (!(length > 0)) return;
  const major = Math.max(ax, ay);
  const minor = Math.max(0, (Math.min(ax, ay) - share * major) / (1 - share));
  const scale = length / Math.hypot(major, minor);
  const x = (ax >= ay ? major : minor) * scale;
  const y = (ax >= ay ? minor : major) * scale;
  out.x = out.x < 0 ? -x : x;
  out.y = out.y < 0 ? -y : y;
}
