/** The three missions in hand, each with its progress and what it pays. */

import { Check, Zap } from 'lucide-react';
import type { MissionView } from '../progress/Progress';
import { formatNumber } from '../utils/MathUtils';

export function MissionList({ missions }: { missions: readonly MissionView[] }): JSX.Element {
  return (
    <ul className="missions">
      {missions.map((mission) => (
        <li key={mission.kind} className={mission.done ? 'mission mission--done' : 'mission'}>
          <span className="mission__label">{mission.label}</span>
          <span className="mission__reward">
            <Zap size={14} strokeWidth={0} fill="currentColor" aria-hidden="true" />
            {mission.reward}
            <span className="visually-hidden"> energy</span>
          </span>
          <span className="meter mission__meter" aria-hidden="true">
            <span style={{ width: `${(mission.progress / mission.target) * 100}%` }} />
          </span>
          <span className="mission__count">
            {mission.done ? (
              <>
                <Check size={14} strokeWidth={3} aria-hidden="true" /> Done
              </>
            ) : (
              `${formatNumber(mission.progress)} / ${formatNumber(mission.target)}`
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
