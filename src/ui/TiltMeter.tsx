/**
 * Live tilt preview for Settings: a dot that moves exactly as the ship would.
 *
 * Sensitivity and dead zone are impossible to judge from numbers, so this shows
 * them. The dot sits dead centre inside the dead zone and touches the rim at
 * full speed. It reads the tilt source once per animation frame and writes the
 * transform straight to the DOM; React does not re-render while it moves.
 */

import { useEffect, useRef } from 'react';

interface TiltMeterProps {
  /** Writes the current steering axis, each in [-1, 1], +Y up. */
  read: (out: { x: number; y: number }) => void;
  /** Takes the current grip as neutral; false until the device is held still. */
  centre: () => boolean;
  calibrated: boolean;
}

export function TiltMeter({ read, centre, calibrated }: TiltMeterProps): JSX.Element {
  const dotRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ read, centre, calibrated });
  latest.current = { read, centre, calibrated };

  useEffect(() => {
    const aim = { x: 0, y: 0 };
    let frame = 0;
    const tick = (): void => {
      frame = requestAnimationFrame(tick);
      const { read: readAim, centre: takeNeutral, calibrated: ready } = latest.current;
      if (!ready) takeNeutral();
      readAim(aim);
      const length = Math.max(1, Math.hypot(aim.x, aim.y));
      const dot = dotRef.current;
      if (!dot) return;
      // Percentages of the travel box, so the CSS alone decides the size.
      dot.style.transform = `translate(${(aim.x / length) * 100}%, ${(-aim.y / length) * 100}%)`;
      dot.dataset.moving = aim.x !== 0 || aim.y !== 0 ? 'true' : 'false';
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="tilt-meter">
      <div className="tilt-meter__dial" aria-hidden="true">
        <div ref={dotRef} className="tilt-meter__travel" data-moving="false">
          <span className="tilt-meter__dot" />
        </div>
      </div>
      <p className="field__hint">
        {calibrated
          ? 'Tilt your device to try it. The dot moves as your ship will: centre is still, the rim is full speed.'
          : 'Hold your device still for a moment.'}
      </p>
    </div>
  );
}
