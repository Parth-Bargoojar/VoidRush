/**
 * The daily challenge: one course a day, the same for everyone. Explains the
 * rules before the first flight and shows the streak it keeps alive.
 */

import { ArrowLeft, CalendarDays, Flame, Play, Zap } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { PROGRESS } from '../config/ProgressConfig';
import { currentStreak, dailyBest, dailyOffer, type Progress } from '../progress/Progress';
import { formatNumber } from '../utils/MathUtils';
import { Modal } from './Modal';

interface DailyProps {
  progress: Progress;
  /** Today as `YYYY-MM-DD`. */
  today: string;
  onFly: () => void;
  onBack: () => void;
  onHover: () => void;
}

function dateLabel(day: string): string {
  // Midday, so no time zone can move it to a neighbouring date.
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export function Daily({ progress, today, onFly, onBack, onHover }: DailyProps): JSX.Element {
  const flyRef = useRef<HTMLButtonElement>(null);
  const { daily } = progress;
  const streak = currentStreak(daily, today);
  const offer = dailyOffer(daily, today);
  const best = dailyBest(daily, today);

  useEffect(() => {
    flyRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <Modal
      title="Daily challenge"
      eyebrow={dateLabel(today)}
      backdrop="menu"
      size="md"
      onClose={onBack}
      closeLabel="Close daily challenge"
      footer={
        <div className="modal__actions">
          <button
            type="button"
            className="button button--secondary"
            onClick={onBack}
            onMouseEnter={onHover}
          >
            <ArrowLeft size={20} strokeWidth={2} aria-hidden="true" />
            Back
          </button>
          <button
            ref={flyRef}
            type="button"
            className="button button--primary"
            onClick={onFly}
            onMouseEnter={onHover}
          >
            <Play size={20} strokeWidth={0} fill="currentColor" aria-hidden="true" />
            {offer.flown ? 'Fly again' : 'Fly'}
          </button>
        </div>
      }
    >
      <div className="daily-grid">
        <div className="stat">
          <span className="stat__label">Streak</span>
          <span className="stat__value stat__value--icon">
            <Flame size={20} strokeWidth={2.25} aria-hidden="true" />
            {streak} {streak === 1 ? 'day' : 'days'}
          </span>
        </div>
        <div className="stat">
          <span className="stat__label">Best today</span>
          <span className="stat__value">{best > 0 ? formatNumber(best) : 'Not flown'}</span>
        </div>
      </div>

      {/* A week of streak, filled up to where it stands. */}
      <ol className="streak" aria-hidden="true">
        {Array.from({ length: PROGRESS.DAILY_REWARD_MAX_DAYS }, (_, i) => (
          <li key={i} className={i < streak ? 'streak__day streak__day--on' : 'streak__day'}>
            {i + 1}
          </li>
        ))}
      </ol>

      <p className="daily-reward">
        {offer.flown ? (
          <>
            <CalendarDays size={18} strokeWidth={2} aria-hidden="true" />
            Streak safe. Fly again to raise today&apos;s best, or come back tomorrow for a new course.
          </>
        ) : (
          <>
            <Zap size={18} strokeWidth={0} fill="currentColor" aria-hidden="true" />
            Fly today for {offer.reward} energy
            {streak > 0 ? ` and a ${offer.streak}-day streak.` : '. The reward grows every day in a row.'}
          </>
        )}
      </p>

      <p className="tip">
        Everyone gets the same course today. No revives, and everyone moves at the standard speed.
      </p>
    </Modal>
  );
}
