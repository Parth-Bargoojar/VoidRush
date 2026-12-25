/**
 * VOIDRUSH — camera feel.
 *
 * The camera never leaves the Z axis: it sits at the player's (x, y) and looks
 * straight down -Z. Everything here is presentation — inertial lag, roll, a
 * speed-driven FOV and impact shake — and none of it feeds back into the
 * simulation, so how the camera behaves can never change whether a run is fair.
 */

import type { PerspectiveCamera } from 'three';
import { CAMERA, MOVEMENT, SPEED } from '../config/GameConfig';
import { clamp, damp } from '../utils/MathUtils';
import { mulberry32 } from '../utils/Random';
import type { Player } from '../types';

/**
 * Portrait screens. The FOV setting is vertical, so on a tall phone the same
 * number shows a narrow slit of the tunnel's width. Below a square aspect the
 * vertical FOV is widened by aspect^-PORTRAIT_FOV_EXPONENT — enough to keep
 * the gaps on either side in view without the fisheye a full correction gives.
 */
const PORTRAIT_FOV_EXPONENT = 0.5;
const PORTRAIT_FOV_CAP = 110;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Behind the start screen the view is framed off-centre: the tunnel recedes to
 * the right of the menu, or above it on an upright phone. Fractions of the
 * screen. ui.css lays the menu out in the space this leaves free.
 */
const MENU_SHIFT_X = 0.2;
const MENU_SHIFT_Y = 0.27;
/** How quickly the view swings to centre as a run begins, and back again. */
const MENU_FRAME_TAU = 0.16;
/** How far the pointer, and a slow idle drift, move the camera, in units. */
const MENU_SWAY = 1.1;
const MENU_SWAY_TAU = 0.5;

/** The vertical FOV that gives a portrait viewport a usable horizontal view. */
export function aspectCorrectedFov(fov: number, aspect: number): number {
  if (!(aspect > 0) || aspect >= 1) return fov;
  const half = Math.tan((fov * DEG_TO_RAD) / 2) / Math.pow(aspect, PORTRAIT_FOV_EXPONENT);
  return Math.min(PORTRAIT_FOV_CAP, (2 * Math.atan(half)) / DEG_TO_RAD);
}

export class CameraController {
  private readonly camera: PerspectiveCamera;
  private readonly noise = mulberry32(0x5eed);

  private lagX = 0;
  private lagY = 0;
  private roll = 0;
  private fov: number;
  private shake = 0;
  /** A momentary widening of the view, in degrees. */
  private kick = 0;
  private kickTarget = 0;
  private shakeScale = CAMERA.SHAKE_DEFAULT;
  private baseFov = CAMERA.FOV_BASE;
  private aspect = 16 / 9;

  /** 1 when framed for the start screen, 0 in flight. */
  private framing = 1;
  private pointerX = 0;
  private pointerY = 0;
  private swayX = 0;
  private swayY = 0;
  private driftClock = 0;

  constructor(
    camera: PerspectiveCamera,
    private readonly reducedMotion = false,
  ) {
    this.camera = camera;
    this.fov = CAMERA.FOV_BASE;
  }

  /** [Design] The camera-shake setting scales impact shake but never gameplay. */
  setShakeScale(value: number): void {
    this.shakeScale = clamp(value, 0, 1);
  }

  setBaseFov(value: number): void {
    this.baseFov = clamp(value, CAMERA.FOV_MIN, CAMERA.FOV_MAX);
  }

  /** Called on resize so portrait screens can widen the projection. */
  setAspect(aspect: number): void {
    this.aspect = aspect;
    this.camera.fov = aspectCorrectedFov(this.fov, this.aspect);
    this.camera.updateProjectionMatrix();
  }

  /** Where the pointer is, each axis in [-1, 1], +Y up. Only menus use it. */
  setPointer(x: number, y: number): void {
    this.pointerX = clamp(x, -1, 1);
    this.pointerY = clamp(y, -1, 1);
  }

  /**
   * Eases between the start screen's off-centre view and the straight-ahead
   * view of a run. In flight this settles to exactly the plain projection.
   */
  private updateFraming(menu: boolean, dt: number): void {
    const target = menu ? 1 : 0;
    this.framing = this.reducedMotion ? target : damp(this.framing, target, MENU_FRAME_TAU, dt);
    if (Math.abs(this.framing - target) < 1e-3) this.framing = target;

    if (this.framing === 0) {
      this.swayX = 0;
      this.swayY = 0;
      if (this.camera.view?.enabled) this.camera.clearViewOffset();
      return;
    }

    if (menu && !this.reducedMotion) {
      this.driftClock += dt;
      const driftX = Math.sin(this.driftClock * 0.23) * 0.35;
      const driftY = Math.sin(this.driftClock * 0.31) * 0.25;
      this.swayX = damp(this.swayX, this.pointerX * 0.65 + driftX, MENU_SWAY_TAU, dt);
      this.swayY = damp(this.swayY, this.pointerY * 0.65 + driftY, MENU_SWAY_TAU, dt);
    }

    const upright = this.aspect < 1;
    const x = upright ? 0 : -MENU_SHIFT_X * this.framing;
    const y = upright ? MENU_SHIFT_Y * this.framing : 0;
    // Sizes are relative, but three.js takes the camera's aspect from them.
    this.camera.setViewOffset(this.aspect, 1, x * this.aspect, y, this.aspect, 1);
  }

  /** Adds an impulse. Shake is only ever triggered by events, never sustained. */
  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount * this.shakeScale);
  }

  /** Widens the view for a moment, as a burst of speed would. */
  addKick(degrees: number): void {
    if (!this.reducedMotion) this.kickTarget = Math.max(this.kickTarget, degrees * this.shakeScale);
  }

  reset(player: Player): void {
    this.lagX = player.x;
    this.lagY = player.y;
    this.roll = 0;
    this.shake = 0;
    this.kick = 0;
    this.kickTarget = 0;
    this.fov = this.baseFov;
  }

  /**
   * Advances the camera by `dt` seconds toward the player's state. Called once
   * per rendered frame rather than per simulation step, because it is purely
   * visual.
   */
  update(player: Player, speed: number, dt: number, menu = false): void {
    this.updateFraming(menu, dt);
    this.lagX = damp(this.lagX, player.x, CAMERA.POSITION_LAG_TAU, dt);
    this.lagY = damp(this.lagY, player.y, CAMERA.POSITION_LAG_TAU, dt);

    // [PRD 28] Roll follows lateral velocity, to a maximum of about 5 degrees.
    const targetRoll = -CAMERA.MAX_ROLL * clamp(player.vx / MOVEMENT.MAX_LATERAL_SPEED, -1, 1);
    this.roll = damp(this.roll, targetRoll, CAMERA.ROLL_TAU, dt);

    // [PRD 27] FOV rises with speed and interpolates smoothly; no abrupt jumps.
    const speedFraction = clamp((speed - SPEED.START) / (SPEED.MAX - SPEED.START), 0, 1);
    const targetFov = clamp(
      this.baseFov + CAMERA.FOV_SPEED_GAIN * speedFraction,
      CAMERA.FOV_MIN,
      CAMERA.FOV_MAX,
    );
    this.fov = damp(this.fov, targetFov, CAMERA.FOV_SMOOTH_TAU, dt);

    this.shake = damp(this.shake, 0, CAMERA.SHAKE_DECAY_TAU, dt);
    const jitter = this.shake * this.shake * CAMERA.SHAKE_AMPLITUDE;

    this.camera.position.set(
      this.lagX + (this.noise() - 0.5) * jitter + this.swayX * MENU_SWAY * this.framing,
      this.lagY + (this.noise() - 0.5) * jitter + this.swayY * MENU_SWAY * this.framing,
      0,
    );
    this.camera.rotation.set(0, 0, this.roll + (this.noise() - 0.5) * jitter * 0.02);

    this.kickTarget = damp(this.kickTarget, 0, CAMERA.KICK_DECAY_TAU, dt);
    this.kick = damp(this.kick, this.kickTarget, CAMERA.KICK_ATTACK_TAU, dt);
    const projected = aspectCorrectedFov(this.fov + this.kick, this.aspect);
    if (Math.abs(this.camera.fov - projected) > 1e-4) {
      this.camera.fov = projected;
      this.camera.updateProjectionMatrix();
    }
  }

  get currentFov(): number {
    return this.fov;
  }

  get currentShake(): number {
    return this.shake;
  }
}
