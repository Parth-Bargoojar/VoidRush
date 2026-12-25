/**
 * The game plays in landscape only on phones and tablets. Held upright, this
 * screen takes the place of every other one until the device is turned.
 *
 * Where the browser can turn the screen itself (Chrome on Android, in
 * fullscreen) one tap does it. Elsewhere, iPhones in particular, the player
 * turns the device and this screen goes away on its own.
 */

import { useEffect, useRef, useState } from 'react';
import { fullscreenSupported, isTablet, lockLandscape, orientationLockSupported } from './device';
import { Wordmark } from './Wordmark';

interface RotateGateProps {
  /** A run is on hold behind this screen. */
  midRun: boolean;
  onClick: () => void;
}

export function RotateGate({ midRun, onClick }: RotateGateProps): JSX.Element {
  // Hide the button where it can do nothing, or once it has been refused.
  const [canLock, setCanLock] = useState(() => fullscreenSupported() && orientationLockSupported());
  const buttonRef = useRef<HTMLButtonElement>(null);
  const device = isTablet() ? 'tablet' : 'phone';

  useEffect(() => {
    buttonRef.current?.focus({ preventScroll: true });
  }, []);

  const rotate = (): void => {
    onClick();
    void lockLandscape().then((locked) => {
      if (!locked) setCanLock(false);
    });
  };

  return (
    <div
      className="rotate-gate"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rotate-gate-title"
      aria-describedby="rotate-gate-body"
    >
      <div className="rotate-gate__logo">
        <Wordmark />
      </div>

      <div className={`rotate-gate__device rotate-gate__device--${device}`} aria-hidden="true">
        <span className="rotate-gate__screen" />
      </div>

      <div className="rotate-gate__text">
        <h2 className="rotate-gate__title" id="rotate-gate-title">
          Turn your {device} sideways
        </h2>
        <p className="rotate-gate__body" id="rotate-gate-body">
          {midRun
            ? 'Your run is paused. Turn back to landscape to carry on.'
            : 'TURBINE RUSH is played in landscape, so you can see what’s coming.'}
        </p>
      </div>

      {canLock && (
        <button
          ref={buttonRef}
          type="button"
          className="button button--primary rotate-gate__action"
          onClick={rotate}
        >
          Switch to landscape
        </button>
      )}

      <p className="rotate-gate__help">
        Screen not turning? Switch off rotation lock on your {device}.
      </p>
    </div>
  );
}
