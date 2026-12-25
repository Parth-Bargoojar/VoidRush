/**
 * The on-screen joystick, built for a phone held in landscape.
 *
 * DYNAMIC (the default) puts the base exactly under the thumb wherever it
 * lands, so a touch never steers by itself and there is no target to find by
 * feel. The base holds still through ordinary pushes; a thumb that slides well
 * past the rim takes it along on a short leash, so reversing is always quick.
 * On release it glides back to its corner. FIXED keeps the base in the corner
 * for players who want a physical anchor; a drag must start on or near it.
 *
 * Steering is the only thing a thumb does here, so by default either thumb may
 * do it, anywhere on the screen. A second touch is ignored while the first is
 * steering, but takes over from a thumb that is only resting on the glass.
 *
 * Like the HUD, this never causes a per-frame React render: pointer moves write
 * transforms straight to the DOM and the axis straight to the input manager.
 * React only re-renders to hide the first-run hint.
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { JOYSTICK } from '../config/JoystickConfig';
import type { JoystickMode, JoystickSide } from '../types';
import {
  dragStick,
  inSteeringZone,
  stickRadius,
  stickTravel,
  type Point,
  type StickGeometry,
  type StickReading,
} from './joystick';

interface TouchControlsProps {
  mode: JoystickMode;
  side: JoystickSide;
  /** Radius multiplier from settings. */
  size: number;
  /** Divides the thumb travel needed for full speed. */
  sensitivity: number;
  onAxis: (x: number, y: number) => void;
}

/** Remembered between runs: the hint has done its job, and which thumb steers. */
let hintDone = false;
let lastSide: 'left' | 'right' = 'left';

export function TouchControls({
  mode,
  side,
  size,
  sensitivity,
  onAxis: onAxisProp,
}: TouchControlsProps): JSX.Element {
  const layerRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);

  const pointerId = useRef<number | null>(null);
  const centre = useRef<Point>({ x: 0, y: 0 });
  // Reused for every move, so a drag allocates nothing.
  const reading = useRef<StickReading>({ axisX: 0, axisY: 0, knobX: 0, knobY: 0 });
  const geometry = useRef<StickGeometry>({ radius: 0, travel: 0, width: 0, height: 0 });
  const [showHint, setShowHint] = useState(!hintDone);
  // With either thumb allowed, the stick waits where it was last used.
  const [restSide, setRestSide] = useState(lastSide);
  const corner = side === 'either' ? restSide : side;

  // The parent re-renders with the HUD; route through a ref so a new callback
  // identity can never reset the stick mid-drag.
  const axisRef = useRef(onAxisProp);
  axisRef.current = onAxisProp;
  const onAxis = (x: number, y: number): void => axisRef.current(x, y);

  const measure = useCallback((): StickGeometry => {
    const g = geometry.current;
    g.width = window.innerWidth;
    g.height = window.innerHeight;
    g.radius = stickRadius(size, g.width, g.height);
    g.travel = stickTravel(g.radius, sensitivity);
    return g;
  }, [size, sensitivity]);

  const restPoint = useCallback((): Point => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, []);

  const place = useCallback((point: Point, knobX: number, knobY: number, active: boolean) => {
    const stick = stickRef.current;
    const knob = knobRef.current;
    if (!stick || !knob) return;
    stick.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
    knob.style.transform = `translate3d(${knobX}px, ${knobY}px, 0)`;
    stick.dataset.active = active ? 'true' : 'false';
  }, []);

  const rest = useCallback(() => {
    layerRef.current?.style.setProperty('--stick-radius', `${measure().radius}px`);
    centre.current = restPoint();
    place(centre.current, 0, 0, false);
  }, [measure, place, restPoint]);

  // Park the stick at its resting corner, and again whenever the screen changes.
  // A phone's toolbar sliding away fires resize mid-drag; the stick must not
  // jump out from under the thumb, so it re-parks on release instead.
  useEffect(() => {
    rest();
    const onResize = (): void => {
      if (pointerId.current === null) rest();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [rest, corner]);

  // Leaving the screen (pause, crash, rotation) must never leave the ship steering.
  useEffect(() => () => axisRef.current(0, 0), []);

  const track = (x: number, y: number): void => {
    const out = dragStick(
      centre.current,
      x,
      y,
      geometry.current,
      mode === 'dynamic',
      reading.current,
    );
    onAxis(out.axisX, out.axisY);
    place(centre.current, out.knobX, out.knobY, true);
  };

  const handleDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // A thumb that is steering keeps the stick; one that is only resting on the
    // glass gives it up to a fresh touch.
    const steering = reading.current.axisX !== 0 || reading.current.axisY !== 0;
    if (pointerId.current !== null && steering) return;

    const x = event.clientX;
    const y = event.clientY;
    const { radius, width } = measure();
    if (!inSteeringZone(x, side, width)) return;

    if (mode === 'fixed') {
      const home = restPoint();
      if (Math.hypot(x - home.x, y - home.y) > radius * JOYSTICK.FIXED_GRAB_RADII) return;
      centre.current = home;
    } else {
      centre.current = { x, y };
      lastSide = x < width / 2 ? 'left' : 'right';
    }

    event.preventDefault();
    pointerId.current = event.pointerId;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture is a nicety; moves still arrive while the finger is over the layer.
    }
    if (showHint) {
      hintDone = true;
      setShowHint(false);
    }
    track(x, y);
  };

  const handleMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerId !== pointerId.current) return;
    event.preventDefault();
    track(event.clientX, event.clientY);
  };

  const handleUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerId !== pointerId.current) return;
    pointerId.current = null;
    reading.current.axisX = 0;
    reading.current.axisY = 0;
    onAxis(0, 0);
    if (side === 'either' && restSide !== lastSide) {
      // The effect above parks the stick once its corner has moved.
      place(centre.current, 0, 0, false);
      setRestSide(lastSide);
    } else {
      rest();
    }
  };

  const hint =
    mode === 'fixed'
      ? 'Drag the stick to steer'
      : side === 'either'
        ? 'Drag anywhere to steer'
        : `Drag on the ${side} to steer`;

  return (
    <div
      ref={layerRef}
      className={`touch-layer touch-layer--${mode}`}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onLostPointerCapture={handleUp}
      onContextMenu={(event) => event.preventDefault()}
      aria-hidden="true"
    >
      <div ref={anchorRef} className={`touch-anchor touch-anchor--${corner}`} />
      <div ref={stickRef} className="stick" data-active="false">
        <div className="stick__base">
          <span className="stick__chevron stick__chevron--up" />
          <span className="stick__chevron stick__chevron--right" />
          <span className="stick__chevron stick__chevron--down" />
          <span className="stick__chevron stick__chevron--left" />
        </div>
        <div ref={knobRef} className="stick__knob" />
      </div>
      {showHint && <div className={`touch-hint touch-hint--${corner}`}>{hint}</div>}
    </div>
  );
}
