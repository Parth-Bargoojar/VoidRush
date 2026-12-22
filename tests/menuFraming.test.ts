/**
 * Behind the start screen the view is aimed off-centre, beside the menu. A run
 * must always get the plain, centred, undistorted view back.
 */

import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA } from '../src/config/GameConfig';
import { CameraController } from '../src/rendering/CameraController';
import { createPlayer } from '../src/game/Player';

const DT = 1 / 60;

function build(aspect: number, reducedMotion = false) {
  const camera = new PerspectiveCamera(CAMERA.FOV_BASE, aspect, CAMERA.NEAR_CLIP, CAMERA.FAR_CLIP);
  const controller = new CameraController(camera, reducedMotion);
  controller.setAspect(aspect);
  const player = createPlayer();
  const run = (seconds: number, menu: boolean): void => {
    for (let t = 0; t < seconds; t += DT) controller.update(player, 30, DT, menu);
    camera.updateMatrixWorld();
  };
  /** Where a direction from the camera lands on screen, in [-1, 1]. */
  const project = (x: number, y: number, z: number): Vector3 =>
    new Vector3(x, y, z).add(camera.position).project(camera);
  return { camera, controller, run, project };
}

describe('start screen framing', () => {
  it('puts the end of the tunnel right of centre on wide screens', () => {
    const { run, project } = build(16 / 9);
    run(1, true);
    const end = project(0, 0, -100);
    expect(end.x).toBeCloseTo(0.4, 2);
    expect(end.y).toBeCloseTo(0, 2);
  });

  it('puts it above centre on upright phones', () => {
    const { run, project } = build(390 / 844);
    run(1, true);
    const end = project(0, 0, -100);
    expect(end.x).toBeCloseTo(0, 2);
    expect(end.y).toBeGreaterThan(0.4);
  });

  it.each([390 / 844, 1, 16 / 9, 21 / 9])('keeps circles round at aspect %f', (aspect) => {
    const { run, project } = build(aspect);
    run(1, true);
    const end = project(0, 0, -10);
    const across = (project(1, 0, -10).x - end.x) * aspect;
    const up = project(0, 1, -10).y - end.y;
    expect(across).toBeCloseTo(up, 5);
  });

  it('returns to exactly the plain view within a second of a run starting', () => {
    const { camera, controller, run } = build(16 / 9);
    controller.setPointer(1, -1);
    run(3, true);
    run(2, false);

    const plain = new PerspectiveCamera(camera.fov, 16 / 9, CAMERA.NEAR_CLIP, CAMERA.FAR_CLIP);
    camera.projectionMatrix.elements.forEach((value, i) => {
      expect(value).toBeCloseTo(plain.projectionMatrix.elements[i]!, 10);
    });
    expect(camera.position.x).toBe(0);
    expect(camera.position.y).toBe(0);
  });

  it('holds still, and cuts straight to the run, with reduced motion', () => {
    const { camera, controller, run } = build(16 / 9, true);
    controller.setPointer(1, 1);
    run(2, true);
    expect(camera.position.x).toBe(0);
    run(DT, false);
    expect(camera.view?.enabled).toBe(false);
  });
});
