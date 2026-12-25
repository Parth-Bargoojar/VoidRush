/**
 * The run's energy: the total, the charge towards a surge, and the last part of
 * a catch, where the energy flies from the burst to the counter. The number
 * only goes up once it has arrived.
 *
 * The flight uses the browser's own animations on elements it adds and removes,
 * so nothing here renders per frame.
 */

import { Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ENERGY } from '../config/EnergyConfig';
import { VISUAL } from '../config/VisualConfig';

const FLIGHT_MS = 360;
const MOTES = 3;
/** Where the renderer's burst sits on the screen, as fractions of it. */
const FROM_X = 0.5;
const FROM_Y = 0.66;

function still(): boolean {
  return (
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Sends the motes from the burst to `target`. */
function fly(target: HTMLElement, layer: HTMLElement, delay: number, count: number): void {
  if (still() || typeof layer.animate !== 'function') return;
  const box = target.getBoundingClientRect();
  const x0 = window.innerWidth * FROM_X;
  const y0 = window.innerHeight * FROM_Y;
  const x1 = box.left + 8;
  const y1 = box.top + box.height / 2;
  for (let i = 0; i < count; i += 1) {
    const mote = document.createElement('span');
    mote.className = 'energy-mote';
    layer.append(mote);
    // Each takes its own arc, bowed below the straight line and clear of the middle.
    const bow = 0.12 + 0.1 * i;
    const mx = x0 + (x1 - x0) * 0.5 - (y1 - y0) * -bow;
    const my = y0 + (y1 - y0) * 0.35 + window.innerHeight * bow * 0.4;
    const at = (x: number, y: number, scale: number): string =>
      `translate(${x}px, ${y}px) scale(${scale})`;
    const flight = mote.animate(
      [
        { transform: at(x0, y0, 0.4), opacity: 0 },
        { transform: at(x0 + (mx - x0) * 0.35, y0 + (my - y0) * 0.5, 1.5), opacity: 1, offset: 0.2 },
        { transform: at(mx, my, 1.2), opacity: 1, offset: 0.55 },
        { transform: at(x1, y1, 0.7), opacity: 1 },
      ],
      { duration: FLIGHT_MS, delay: delay + i * 45, easing: 'cubic-bezier(0.45, 0, 0.7, 0.6)', fill: 'backwards' },
    );
    flight.onfinish = () => mote.remove();
    flight.oncancel = () => mote.remove();
  }
}

interface EnergyCounterProps {
  energy: number;
  /** Cells caught towards the next surge. */
  charge: number;
}

export function EnergyCounter({ energy, charge }: EnergyCounterProps): JSX.Element {
  const rowRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLSpanElement>(null);
  const gainRef = useRef<HTMLSpanElement>(null);
  /** What the counter shows: the truth, as soon as it has flown there. */
  const [shown, setShown] = useState({ energy, charge });
  const last = useRef(energy);

  useEffect(() => {
    const gained = energy - last.current;
    last.current = energy;
    const row = rowRef.current;
    const layer = layerRef.current;
    if (gained <= 0 || !row || !layer) {
      setShown({ energy, charge });
      return;
    }
    const surge = charge === 0;
    const burst = VISUAL.ENERGY_PULL_SECONDS * 1000;
    fly(row, layer, burst, surge ? MOTES + 3 : MOTES);
    const wait = still() ? 0 : burst + FLIGHT_MS;
    const land = setTimeout(() => {
      // A surge fills the last step before it empties them all.
      setShown({ energy, charge: surge ? ENERGY.CHARGE_CELLS : charge });
      if (still() || typeof row.animate !== 'function') return;
      row.animate(
        [
          { transform: 'scale(1)' },
          { transform: `scale(${surge ? 1.55 : 1.32})`, offset: 0.3 },
          { transform: 'scale(1)' },
        ],
        { duration: surge ? 420 : 260, easing: 'ease-out' },
      );
      const gain = gainRef.current;
      if (!gain) return;
      gain.textContent = `+${gained}`;
      gain.animate(
        [
          { opacity: 0, transform: 'translateY(6px)' },
          { opacity: 1, transform: 'translateY(0)', offset: 0.15 },
          { opacity: 1, transform: 'translateY(-3px)', offset: 0.7 },
          { opacity: 0, transform: 'translateY(-12px)' },
        ],
        { duration: 850, easing: 'ease-out', fill: 'forwards' },
      );
    }, wait);
    const empty = surge ? setTimeout(() => setShown({ energy, charge }), wait + 520) : undefined;
    return () => {
      clearTimeout(land);
      clearTimeout(empty);
      // Cut short by the next catch or a pause: never leave an old number up.
      setShown((now) => (now.energy < energy ? { energy, charge } : now));
    };
  }, [energy, charge]);

  return (
    <div className="hud__energy" ref={rowRef}>
      <Zap size={20} strokeWidth={0} fill="currentColor" aria-hidden="true" />
      <span className="visually-hidden">Energy </span>
      <span className="hud__energy-value">{shown.energy}</span>
      <span className="charge" aria-hidden="true">
        {Array.from({ length: ENERGY.CHARGE_CELLS }, (_, i) => (
          <span key={i} className={i < shown.charge ? 'charge__on' : undefined} />
        ))}
      </span>
      <span className="hud__gain" ref={gainRef} aria-hidden="true" />
      <span ref={layerRef} aria-hidden="true" />
    </div>
  );
}
