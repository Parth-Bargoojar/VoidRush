/**
 * VOIDRUSH — the on-screen joystick's geometry, kept free of the DOM so it can
 * be tested directly. TouchControls owns the pointer events and the drawing.
 */

import { JOYSTICK } from '../config/JoystickConfig';
import { assistAxes, expoCurve } from '../input/response';
import type { JoystickSide } from '../types';
import { clamp } from '../utils/MathUtils';

export interface Point {
  x: number;
  y: number;
}

export interface StickReading {
  /** Steering axis, vector length at most 1, +Y up. */
  axisX: number;
  axisY: number;
  /** Knob offset from the base centre in CSS pixels, clamped to the rim. */
  knobX: number;
  knobY: number;
}

export interface StickGeometry {
  /** Radius of the drawn base. */
  radius: number;
  /** Thumb movement that reaches the rim: the radius divided by sensitivity. */
  travel: number;
  /** Viewport size, for edge compensation. */
  width: number;
  height: number;
}

/** The stick's radius: scaled by the setting, never over a fifth of the short side. */
export function stickRadius(size: number, width: number, height: number): number {
  const limit = Math.min(width, height) * JOYSTICK.MAX_SHORT_SIDE_FRACTION;
  return Math.max(JOYSTICK.RADIUS_MIN, Math.min(JOYSTICK.RADIUS * size, limit));
}

/** Thumb travel to the rim at a sensitivity setting. */
export function stickTravel(radius: number, sensitivity: number): number {
  const gain = Number.isFinite(sensitivity) ? sensitivity : JOYSTICK.SENSITIVITY_DEFAULT;
  return radius / clamp(gain, JOYSTICK.SENSITIVITY_MIN, JOYSTICK.SENSITIVITY_MAX);
}

/** Whether a touch at `x` may steer. EITHER takes a thumb anywhere. */
export function inSteeringZone(x: number, side: JoystickSide, width: number): boolean {
  if (side === 'either') return true;
  return side === 'left' ? x < width / 2 : x >= width / 2;
}

/**
 * How much to magnify movement along one direction so that full deflection
 * still fits on the glass between the base centre and the screen edge.
 */
function edgeGain(room: number, travel: number): number {
  const reachable = Math.max(room - JOYSTICK.EDGE_RESERVE, JOYSTICK.EDGE_TRAVEL_MIN);
  return reachable < travel ? travel / reachable : 1;
}

/**
 * Converts the thumb's position into a steering axis, and moves `centre` when
 * `leashed` and the thumb has pulled past the leash.
 *
 * The centre starts exactly under the thumb, wherever that is, so a touch never
 * steers by itself. Writes into `out` and allocates nothing.
 */
export function dragStick(
  centre: Point,
  thumbX: number,
  thumbY: number,
  geometry: StickGeometry,
  leashed: boolean,
  out: StickReading,
): StickReading {
  out.axisX = 0;
  out.axisY = 0;
  out.knobX = 0;
  out.knobY = 0;
  const { radius, travel, width, height } = geometry;
  if (!(radius > 0) || !(travel > 0)) return out;

  const dx = thumbX - centre.x;
  const dy = thumbY - centre.y;
  const gainX = edgeGain(dx < 0 ? centre.x : width - centre.x, travel);
  const gainY = edgeGain(dy < 0 ? centre.y : height - centre.y, travel);
  // Offset in units of travel: 1 is the rim.
  const ux = (dx * gainX) / travel;
  const uy = (dy * gainY) / travel;
  const distance = Math.hypot(ux, uy);
  if (!(distance > 0)) return out;

  if (leashed && distance > JOYSTICK.LEASH) {
    const slack = 1 - JOYSTICK.LEASH / distance;
    centre.x += dx * slack;
    centre.y += dy * slack;
  }

  const deflection = Math.min(distance, 1);
  const dirX = ux / distance;
  const dirY = uy / distance;
  out.knobX = dirX * deflection * radius;
  out.knobY = dirY * deflection * radius;

  const span = JOYSTICK.OUTER_ZONE - JOYSTICK.DEAD_ZONE;
  const magnitude = expoCurve((deflection - JOYSTICK.DEAD_ZONE) / span, JOYSTICK.EXPO);
  if (magnitude === 0) return out;

  axis.x = dirX * magnitude;
  // Screen Y grows downwards; steering Y is up. `0 -` keeps a level stick at +0.
  axis.y = 0 - dirY * magnitude;
  assistAxes(axis, JOYSTICK.AXIS_ASSIST);
  out.axisX = axis.x;
  out.axisY = axis.y;
  return out;
}

const axis = { x: 0, y: 0 };
