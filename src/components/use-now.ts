import { useEffect, useState } from 'react';

const MINUTE = 60_000;

/** Re-renders every `interval` ms while `active`, for running clocks (the desktop's `useNow`). */
export function useNow(active: boolean, interval = MINUTE): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [active, interval]);
  return now;
}
