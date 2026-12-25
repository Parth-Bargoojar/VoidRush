/**
 * Today's three missions. They stay all day, done or not, and three new ones
 * take their place at the player's midnight.
 */

import { ArrowLeft, Clock, Zap } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { missionViews, type Progress } from '../progress/Progress';
import { formatNumber } from '../utils/MathUtils';
import { dateLabel, useTimeLeft } from './clock';
import { MissionList } from './MissionList';
import { Modal } from './Modal';

interface MissionsProps {
  progress: Progress;
  /** Today as `YYYY-MM-DD`. */
  today: string;
  onBack: () => void;
  onHover: () => void;
}

export function Missions({ progress, today, onBack, onHover }: MissionsProps): JSX.Element {
  const backRef = useRef<HTMLButtonElement>(null);
  const timeLeft = useTimeLeft();
  const missions = missionViews(progress);
  const done = missions.filter((mission) => mission.done).length;

  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <Modal
      title="Today's missions"
      eyebrow={dateLabel(today)}
      aside={
        <p className="balance">
          <Zap size={20} strokeWidth={0} fill="currentColor" aria-hidden="true" />
          <strong>{formatNumber(progress.energy)}</strong> energy
        </p>
      }
      backdrop="menu"
      size="md"
      onClose={onBack}
      closeLabel="Close missions"
      className="modal--missions"
      footer={
        <button
          ref={backRef}
          type="button"
          className="button button--primary button--block"
          onClick={onBack}
          onMouseEnter={onHover}
        >
          <ArrowLeft size={20} strokeWidth={2} aria-hidden="true" />
          Back
        </button>
      }
    >
      <p className="missions-day">
        <strong>
          {done === missions.length ? 'All done for today' : `${done} of ${missions.length} done`}
        </strong>
        <span>
          <Clock size={16} strokeWidth={2.25} aria-hidden="true" />
          New missions in {timeLeft}
        </span>
      </p>
      <MissionList missions={missions} />
      <p className="tip">
        Missions pay energy to spend in the Shop. Green cells in flight are energy too, and every
        fifth one pays a bonus. Round badges are power-ups.
      </p>
    </Modal>
  );
}
