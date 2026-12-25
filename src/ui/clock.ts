/** The player's own clock, for screens that change with the day. */

import { useEffect, useState } from 'react';
import { dayKey, minutesLeft } from '../progress/Daily';

/** Re-reads the time every few seconds, and at once when the page is looked at again. */
function useClock<T extends string | number>(read: (now: Date) => T): T {
  const [value, setValue] = useState(() => read(new Date()));
  useEffect(() => {
    // Setting the same value again renders nothing.
    const tick = (): void => setValue(read(new Date()));
    const timer = setInterval(tick, 5_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [read]);
  return value;
}

/** Today as `YYYY-MM-DD`. Changes at midnight, even on an open screen. */
export function useToday(): string {
  return useClock(dayKey);
}

/** The time left today, such as `5 h 12 min`. */
export function useTimeLeft(): string {
  const minutes = useClock(minutesLeft);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

export function dateLabel(day: string): string {
  // Midday, so no time zone can move it to a neighbouring date.
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}
