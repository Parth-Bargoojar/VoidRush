/**
 * Results screen. No confirmation dialogs: RESTART begins a new run
 * immediately, which is the whole "one more run" loop. Once per run, REVIVE
 * carries the crashed run on instead.
 *
 * The buttons arm a moment after the screen appears. On a touchscreen the
 * player's thumb is usually still steering when the run ends, and a stray tap
 * during the fade must not throw them back to the main menu.
 */

import { HeartPulse, Home, RotateCcw, Trophy, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { nextUnlock, type Progress, type RunReport } from '../progress/Progress';
import type { RunStats } from '../types';
import { formatNumber, formatTime } from '../utils/MathUtils';
import { MissionList } from './MissionList';
import { Modal } from './Modal';
import { StreakCount, StreakWeek } from './Streak';

/** Matches the results fade-in, so the buttons arm as the panel settles. */
const ARM_DELAY_MS = 450;

interface GameOverProps {
  run: RunStats;
  /** What the run earned. */
  report: RunReport;
  progress: Progress;
  /** This run may be carried on from the crash. */
  canRevive: boolean;
  onRevive: () => void;
  onRestart: () => void;
  onMainMenu: () => void;
  onHover: () => void;
}

/** How the score compares with the one to beat, in words. */
function bestText(score: number, target: number, daily: boolean): string {
  const name = daily ? "today's best" : 'your best';
  if (target === 0) return daily ? 'First flight of the day' : 'Your first score to beat';
  if (score > target) return `${formatNumber(score - target)} above ${daily ? "today's" : 'your'} old best`;
  if (score === target) return `Level with ${name}`;
  return `${formatNumber(target - score)} short of ${name}`;
}

export function GameOver({
  run,
  report,
  progress,
  canRevive,
  onRevive,
  onRestart,
  onMainMenu,
  onHover,
}: GameOverProps): JSX.Element {
  const primaryRef = useRef<HTMLButtonElement>(null);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true });
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const { daily } = report;
  // In the challenge the score to beat is the day's own.
  const target = daily ? daily.previousBest : run.previousBest;
  const isBest = run.score > target;
  const earned = report.collected + report.missionReward + report.dailyReward;
  const unlock = nextUnlock(progress);
  const allDone = report.missions.every((mission) => mission.done);

  return (
    <Modal
      title="Run Over"
      eyebrow={daily ? 'Daily challenge' : run.isNewBest ? 'Personal record' : 'Results'}
      backdrop="results"
      size="lg"
      className={armed ? 'modal--results' : 'modal--results modal--unarmed'}
      footer={
        <div className={canRevive ? 'modal__actions modal__actions--revive' : 'modal__actions'}>
          <button
            type="button"
            className="button button--secondary"
            onClick={onMainMenu}
            onMouseEnter={onHover}
          >
            <Home size={20} strokeWidth={2} aria-hidden="true" />
            Main Menu
          </button>
          <button
            ref={canRevive ? undefined : primaryRef}
            type="button"
            className={canRevive ? 'button button--secondary' : 'button button--primary'}
            onClick={onRestart}
            onMouseEnter={onHover}
          >
            <RotateCcw size={20} strokeWidth={2.25} aria-hidden="true" />
            Restart
          </button>
          {canRevive && (
            <button
              ref={primaryRef}
              type="button"
              className="button button--primary"
              onClick={onRevive}
              onMouseEnter={onHover}
              aria-describedby="revive-note"
            >
              <HeartPulse size={20} strokeWidth={2.25} aria-hidden="true" />
              Revive
            </button>
          )}
        </div>
      }
    >
      {/* Announced once, rather than statistics being read out every frame. */}
      <div role="status" aria-live="polite" className="visually-hidden">
        Run over. Score {run.score}. {run.obstaclesCleared} obstacles cleared.
      </div>

      <div className="results">
        <div className="results__run">
          <div className="results-hero">
            <span className="stat__label">Score</span>
            <span className="results-hero__value">{formatNumber(run.score)}</span>
            {isBest && (
              <span className="new-best">
                <Trophy size={14} strokeWidth={2.25} aria-hidden="true" />
                {daily ? "Today's best" : 'New best'}
              </span>
            )}
          </div>

          <div className="best-bar">
            <span className="meter" aria-hidden="true">
              <span
                className={isBest ? 'meter__fill--best' : undefined}
                style={{ width: `${isBest ? 100 : (run.score / target) * 100}%` }}
              />
            </span>
            <span>{bestText(run.score, target, daily !== null)}</span>
          </div>

          <div className="results-grid">
            <div className="stat">
              <span className="stat__label">Time</span>
              <span className="stat__value">{formatTime(run.timeSeconds)}</span>
            </div>
            <div className="stat">
              <span className="stat__label">Obstacles</span>
              <span className="stat__value">{formatNumber(run.obstaclesCleared)}</span>
            </div>
            <div className="stat">
              <span className="stat__label">Combo</span>
              <span className="stat__value">×{run.maxCombo}</span>
            </div>
            <div className="stat">
              <span className="stat__label">Near misses</span>
              <span className="stat__value">{formatNumber(run.nearMisses)}</span>
            </div>
          </div>

          {canRevive && (
            <p className="revive-note" id="revive-note">
              Revive once per run: keep your score and speed, lose your combo.
            </p>
          )}
        </div>

        <div className="results__rewards">
          {daily && (
            <div className="results-streak">
              <StreakCount streak={daily.streak} safe>
                <StreakWeek streak={daily.streak} />
              </StreakCount>
            </div>
          )}
          <p className="balance">
            <Zap size={20} strokeWidth={0} fill="currentColor" aria-hidden="true" />
            <strong>+{formatNumber(earned)}</strong> energy
          </p>
          <MissionList missions={report.missions} />
          {allDone ? (
            <p className="results__next">All three done. New missions tomorrow.</p>
          ) : (
            unlock && (
              <p className="results__next">
                {progress.energy >= unlock.price
                  ? `You can buy ${unlock.name} in the Shop.`
                  : `${formatNumber(unlock.price - progress.energy)} more energy buys ${unlock.name}`}
              </p>
            )
          )}
        </div>
      </div>
    </Modal>
  );
}
