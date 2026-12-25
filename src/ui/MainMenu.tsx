/**
 * Main menu. The live tunnel renders behind at reduced intensity through the
 * same renderer and the same WebGL context — this screen is an overlay on the
 * game, not a separate page. The view behind is framed off-centre, so the menu
 * sits beside the tunnel rather than over it (see CameraController).
 */

import { Info, Maximize, Minimize, Play, Settings } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { JoystickSide, PersistedStats } from '../types';
import { formatNumber, formatTime } from '../utils/MathUtils';
import { InstallAction } from '../pwa/InstallAction';
import { fullscreenSupported, toggleFullscreen, useFullscreen } from './device';
import { Wordmark } from './Wordmark';
import { PAUSE_KEY } from '../config/Platform';

interface MainMenuProps {
  stats: PersistedStats;
  touch: boolean;
  /** Tilt steers: the hint describes tilting instead of the joystick. */
  tilt: boolean;
  /** A game controller is connected: the hint describes its buttons. */
  gamepad?: boolean;
  /** A short line about the controls, e.g. why tilt is not in use. */
  controlNote?: string | null;
  /** Where on the screen the joystick answers. */
  side: JoystickSide;
  onPlay: () => void;
  onSettings: () => void;
  onCredits: () => void;
  onInstallClick: () => void;
  onHover: () => void;
}

export function MainMenu({
  stats,
  touch,
  tilt,
  gamepad = false,
  controlNote = null,
  side,
  onPlay,
  onSettings,
  onCredits,
  onInstallClick,
  onHover,
}: MainMenuProps): JSX.Element {
  const playRef = useRef<HTMLButtonElement>(null);
  const fullscreen = useFullscreen();

  // Focus lands on PLAY so the whole game is reachable from the keyboard alone.
  useEffect(() => {
    playRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="screen screen--menu screen--main">
      {fullscreenSupported() && (
        <button
          type="button"
          className="button button--icon screen__corner"
          onClick={toggleFullscreen}
          aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        >
          {fullscreen ? (
            <Minimize size={20} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Maximize size={20} strokeWidth={2} aria-hidden="true" />
          )}
        </button>
      )}

      <div className="menu">
        <div className="menu__brand">
          <h1 className="title">
            <span className="visually-hidden">TURBINE RUSH</span>
            <Wordmark />
          </h1>
          <p className="subtitle">Endless flight</p>
        </div>

        <div className="menu__actions">
          <button
            ref={playRef}
            type="button"
            className="button button--primary button--play"
            onClick={onPlay}
            onMouseEnter={onHover}
          >
            Play
            <Play size={24} strokeWidth={0} fill="currentColor" aria-hidden="true" />
          </button>
          <button type="button" className="menu-link" onClick={onSettings} onMouseEnter={onHover}>
            Settings
            <Settings size={20} strokeWidth={2} aria-hidden="true" />
          </button>
          <button type="button" className="menu-link" onClick={onCredits} onMouseEnter={onHover}>
            Credits
            <Info size={20} strokeWidth={2} aria-hidden="true" />
          </button>
          <InstallAction onHover={onHover} onClick={onInstallClick} />
        </div>

        {stats.bestScore > 0 && (
          <dl className="menu__stats">
            <div className="menu__best">
              <dt>Best score</dt>
              <dd>{formatNumber(stats.bestScore)}</dd>
            </div>
            <div>
              <dt>Longest</dt>
              <dd>{formatTime(stats.bestTime)}</dd>
            </div>
            <div>
              <dt>Runs</dt>
              <dd>{formatNumber(stats.totalRuns)}</dd>
            </div>
          </dl>
        )}
      </div>

      <footer className="menu__footer">
        <p className="menu__hint">
          {tilt ? (
            'Tilt to steer · Tap ❚❚ to pause'
          ) : gamepad ? (
            <>
              Left stick or D-pad to steer · <kbd>Start</kbd> to pause
            </>
          ) : touch ? (
            `Drag ${side === 'either' ? 'anywhere' : `on the ${side}`} to steer · Tap ❚❚ to pause`
          ) : (
            <>
              <kbd>W</kbd>
              <kbd>A</kbd>
              <kbd>S</kbd>
              <kbd>D</kbd> to steer · <kbd>{PAUSE_KEY}</kbd> to pause
            </>
          )}
          {controlNote && (
            <span className="menu__note" role="status">
              {controlNote}
            </span>
          )}
        </p>
        <p className="menu__creator">
          Created by <span className="menu__creator-name">Parth Bargoojar</span>
        </p>
      </footer>
    </div>
  );
}
