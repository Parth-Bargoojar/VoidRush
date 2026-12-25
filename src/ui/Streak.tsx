/**
 * The daily streak: a flame, the number of days in a row, and the week around
 * it. The flame burns once today's challenge is flown and is grey with no
 * streak; in between it glows low, because today still has to be flown.
 */

import type { ReactNode } from 'react';
import { streakWeek } from '../progress/Progress';

interface StreakCountProps {
  streak: number;
  /** Today's challenge has been flown. */
  safe: boolean;
  /** Beside the number, under its label. */
  children?: ReactNode;
}

export function StreakCount({ streak, safe, children }: StreakCountProps): JSX.Element {
  return (
    <span className="streak" data-flame={streak === 0 ? 'out' : safe ? 'lit' : 'low'}>
      <svg className="streak__flame" viewBox="4 1 16 21" aria-hidden="true">
        <path
          className="streak__fire"
          d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
        />
        <path
          className="streak__core"
          d="M12.2 20.6a3.5 3.5 0 0 0 3.5-3.5c0-1.6-1-2.6-1.9-3.6-.7-.7-1.1-1.4-1.2-2.3-1.9 1.3-3.9 3.4-3.9 5.9a3.5 3.5 0 0 0 3.5 3.5z"
        />
      </svg>
      <span className="streak__number">{streak}</span>
      <span className="streak__side">
        <span className="streak__label">day streak</span>
        {children}
      </span>
    </span>
  );
}

/** Seven days as bars, or as numbered boxes. The next one to earn is marked. */
export function StreakWeek({ streak, numbered = false }: { streak: number; numbered?: boolean }): JSX.Element {
  return (
    <span className={numbered ? 'week week--numbered' : 'week'} aria-hidden="true">
      {streakWeek(streak).map(({ day, on }) => (
        <span
          key={day}
          className={on ? 'week__day week__day--on' : day === streak + 1 ? 'week__day week__day--next' : 'week__day'}
        >
          {numbered && day}
        </span>
      ))}
    </span>
  );
}
