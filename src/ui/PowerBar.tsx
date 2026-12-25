/**
 * The power-ups in force: a badge each, with a bar running down under the timed
 * ones, and a tint at the edges of the screen that leaves the middle clear.
 */

import { Clock, Magnet, Shield } from 'lucide-react';
import type { HudSnapshot } from '../types';

/** The bar blinks for the last part, as a warning. */
const LOW = 0.25;

type Powers = Pick<HudSnapshot, 'shield' | 'magnet' | 'slow'>;

export function PowerBar({ shield, magnet, slow }: Powers): JSX.Element | null {
  if (!shield && magnet <= 0 && slow <= 0) return null;
  const timed = [
    { id: 'magnet', label: 'Magnet', left: magnet, Icon: Magnet },
    { id: 'slow', label: 'Slow motion', left: slow, Icon: Clock },
  ];
  return (
    <div className="powers">
      {shield && (
        <div className="power power--shield">
          <Shield size={20} strokeWidth={2.5} fill="currentColor" fillOpacity={0.35} aria-hidden="true" />
          <span className="visually-hidden">Shield ready</span>
        </div>
      )}
      {timed.map(
        ({ id, label, left, Icon }) =>
          left > 0 && (
            <div key={id} className={`power power--${id}${left <= LOW ? ' power--low' : ''}`}>
              <Icon size={20} strokeWidth={2.5} aria-hidden="true" />
              <span className="visually-hidden">{label} on</span>
              <span className="power__left" aria-hidden="true">
                <span style={{ transform: `scaleX(${left})` }} />
              </span>
            </div>
          ),
      )}
    </div>
  );
}

export function PowerGlow({ shield, magnet, slow }: Powers): JSX.Element | null {
  // One at a time: the tints would add up to a haze.
  const kind = slow > 0 ? 'slow' : magnet > 0 ? 'magnet' : shield ? 'shield' : null;
  return kind && <div key={kind} className={`power-glow power--${kind}`} />;
}
