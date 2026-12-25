/**
 * VOIDRUSH — tilt (device orientation) steering constants.
 *
 * Every number the gyroscope pipeline uses lives here so the feel can be tuned
 * in one place. Angles are in degrees, times in milliseconds unless noted.
 *
 * The pipeline these feed, in order:
 *   DeviceOrientation → screen-frame "up" → adaptive filter → roll/pitch minus
 *   neutral → dead zone → sensitivity → response curve → clamp to ±1
 */

import { frozen } from './frozen';

export const TILT = frozen({
  /** Tilt inside this band around neutral produces no movement. */
  DEAD_ZONE_DEFAULT: 1,
  DEAD_ZONE_MIN: 0,
  DEAD_ZONE_MAX: 5,
  /**
   * The dead zone of one axis widens by this share of the tilt on the other.
   * Turning a reclined phone like a wheel also changes its pitch by a few
   * degrees; this keeps a hard turn from climbing or diving.
   */
  CROSS_AXIS_DEAD_ZONE: 0.05,

  /**
   * Tilt beyond neutral that produces full deflection, at sensitivity 1. Pitch
   * needs less: wrists have less range that way, and tipping the screen far
   * back or forward spoils the view of it.
   */
  MAX_ROLL: 18,
  MAX_PITCH: 15,
  /**
   * Sensitivity divides both maxima. The effective maximum is never allowed
   * closer than this to the dead zone, so the curve always has room to rise.
   */
  MIN_RESPONSE_SPAN: 4,

  SENSITIVITY_DEFAULT: 1,
  SENSITIVITY_MIN: 0.5,
  SENSITIVITY_MAX: 2,

  /**
   * Cubic share of the response curve (see `expoCurve`). Kept nearly straight:
   * in simulated play, every step toward a softer centre cost survival time,
   * because the medium leans that dodge an obstacle came out too slow.
   */
  EXPO: 0.1,

  /**
   * A reclined phone turned like a wheel lowers its edge less than an upright
   * one turned by the same angle. Roll is magnified to make up for part of
   * that, by at most this much, so sensitivity does not depend on the grip.
   */
  GRIP_GAIN_MAX: 1.35,

  /**
   * Adaptive low-pass on the sensor (the One Euro filter): heavy smoothing
   * while the hand is still, almost none while it moves. The cutoff in Hz is
   * MIN_CUTOFF + CUTOFF_PER_SPEED x angular speed in degrees per second.
   */
  FILTER_MIN_CUTOFF: 3,
  FILTER_CUTOFF_PER_SPEED: 0.25,
  /** Cutoff for the speed estimate itself, in Hz. */
  FILTER_SPEED_CUTOFF: 6,
  /** A gap between readings longer than this restarts the filter, in seconds. */
  FILTER_MAX_GAP: 0.25,

  /**
   * Time constant, in seconds, of the low-pass applied in the game loop. It
   * only bridges the steps between sensor readings (60 Hz against the
   * simulation's 120 Hz); noise is the adaptive filter's job.
   */
  SMOOTHING_TAU: 0.012,

  /**
   * Automatic centring. Every start and resume takes the pose the device is
   * being held in as neutral. HOLD_TAU is the averaging window for that pose,
   * HOLD_MIN_SECONDS how much of it must have been seen, and HOLD_MAX_SPREAD
   * how much it may wander, in degrees. A pose that does not qualify yet is
   * tried again for RECENTRE_SECONDS. Readings further apart than HOLD_MAX_GAP
   * seconds start the average over; a shorter stall does not.
   */
  HOLD_TAU: 0.15,
  HOLD_MIN_SECONDS: 0.2,
  HOLD_MAX_SPREAD: 4,
  HOLD_MAX_GAP: 1,
  RECENTRE_SECONDS: 1,
  /**
   * From then on neutral creeps toward how the device is held, so a grip that
   * slowly sags never turns into drift: quickly for SETTLE_SECONDS after a
   * start, to undo the nudge of tapping the button, then very slowly. Tilts
   * beyond CENTRE_BAND degrees are deliberate and never move it.
   */
  SETTLE_SECONDS: 0.6,
  SETTLE_TAU: 0.25,
  CENTRE_TAU: 6,
  CENTRE_BAND: 5,

  /**
   * No valid reading for this long marks the sensor lost. Like the probe below,
   * counted in game time, so a stalled frame or a page left in the background
   * is never mistaken for a dead sensor.
   */
  SENSOR_TIMEOUT_MS: 500,
  /**
   * A device that has not produced one valid reading after listening for this
   * long is treated as having no sensor (desktop browsers expose the API with
   * nothing behind it).
   */
  PROBE_TIMEOUT_MS: 1500,

  /** Calibration: short settle, then samples averaged across the countdown. */
  CALIBRATION_SETTLE_MS: 400,
  CALIBRATION_COUNT_STEP_MS: 260,
  CALIBRATION_COUNT_FROM: 3,
  CALIBRATION_READY_MS: 250,
  /** Fewer samples than this means the sensor is not really delivering. */
  CALIBRATION_MIN_SAMPLES: 5,
  /** Larger angular spread than this means the device was moving. */
  CALIBRATION_MAX_SPREAD: 4,
  /** Unsteady attempts retried before the average is accepted anyway. */
  CALIBRATION_RETRIES: 2,
});
