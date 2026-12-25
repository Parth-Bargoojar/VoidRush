/**
 * The daily challenge: one course a day, the same for everyone. Explains the
 * rules before the first flight and shows the streak it keeps alive.
 */

import { ArrowLeft, CalendarDays, Clock, Play, Zap } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { currentStreak, dailyBest, dailyOffer, type Progress } from '../progress/Progress';
import { formatNumber } from '../utils/MathUtils';
import { dateLabel, useTimeLeft } from './clock';
import { Modal } from './Modal';
import { StreakCount, StreakWeek } from './Streak';

interface DailyProps {
  progress: Progress;
  /** Today as `YYYY-MM-DD`. */
  today: string;
  onFly: () => void;
  onBack: () => void;
  onHover: () => void;
}

export function Daily({ progress, today, onFly, onBack, onHover }: DailyProps): JSX.Element {
  const flyRef = useRef<HTMLButtonElement>(null);
  const { daily } = progress;
  const streak = currentStreak(daily, today);
  const offer = dailyOffer(daily, today);
  const best = dailyBest(daily, today);
  const timeLeft = useTimeLeft();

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
      <div className="daily-streak">
        <StreakCount streak={streak} safe={offer.flown}>
          <span className="streak__note">
            {offer.flown
              ? 'Safe for today'
              : streak > 0
                ? `Fly in the next ${timeLeft} to keep it`
                : 'Fly today to start one'}
          </span>
        </StreakCount>
        <StreakWeek streak={streak} numbered />
      </div>

      <p className="daily-reward">
        {offer.flown ? (
          <>
            <CalendarDays size={18} strokeWidth={2} aria-hidden="true" />
            Come back tomorrow for day {streak + 1}, or fly again to beat today&apos;s best.
          </>
        ) : (
          <>
            <Zap size={18} strokeWidth={0} fill="currentColor" aria-hidden="true" />
            Fly today for {offer.reward} energy
            {streak > 0 ? ` and a ${offer.streak}-day streak.` : '. The reward grows every day in a row.'}
          </>
        )}
      </p>

      <p className="daily-best">
        <span>
          Best today <strong>{best > 0 ? formatNumber(best) : 'Not flown'}</strong>
        </span>
        <span>
          <Clock size={16} strokeWidth={2.25} aria-hidden="true" />
          New course in {timeLeft}
        </span>
      </p>

      <p className="tip">
        Everyone gets the same course today. No revives, and everyone moves at the standard speed.
      </p>
    </Modal>
  );
}
