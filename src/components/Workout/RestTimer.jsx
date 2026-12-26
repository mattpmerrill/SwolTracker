import { useLayoutEffect, useState } from 'react';
import { useRestCountdown } from '../../hooks/useRestCountdown';
import Button from '../ui/Button';

export const REST_BAR_HEIGHT = 72;

/** The content column around the screen, so the fixed bar docks under it and not under a side rail. */
function useColumn(anchorRef) {
  const [column, setColumn] = useState(null);
  useLayoutEffect(() => {
    const node = anchorRef?.current?.parentElement;
    if (!node) return undefined;
    const measure = () => {
      const { left, width } = node.getBoundingClientRect();
      setColumn({ left, width });
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [anchorRef]);
  return column;
}

/**
 * The rest countdown, docked above the tab bar. Auto-dismisses at zero; Skip ends it early.
 *
 * Props:
 *   restSeconds — recommended rest duration (default 90s)
 *   next        — what comes after the rest, in words
 *   anchorRef   — the screen's root element
 *   onDismiss   — called when timer is dismissed or completes
 */
export default function RestTimer({ restSeconds = 90, next = '', anchorRef, onDismiss }) {
  const secondsLeft = useRestCountdown(restSeconds, onDismiss);
  const column = useColumn(anchorRef);

  // The estimated-PR banner shares this dock and sits above the bar, never on it.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--rest-h', `${REST_BAR_HEIGHT}px`);
    return () => root.style.removeProperty('--rest-h');
  }, []);

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const pct = ((restSeconds - secondsLeft) / restSeconds) * 100;

  return (
    <div
      data-testid="rest-timer"
      data-dock
      className="fixed z-50 bg-raise-2"
      style={{
        bottom: 'var(--tabbar-h, calc(76px + env(safe-area-inset-bottom, 0px)))',
        height: REST_BAR_HEIGHT,
        left: column?.left ?? 0,
        width: column?.width ?? '100%',
      }}
    >
      <div aria-hidden="true" className="absolute left-0 top-0 h-[3px] bg-ember motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear" style={{ width: `${pct}%` }} />
      <div className="mx-auto max-w-[520px] h-full pl-5 pr-3 flex items-center gap-4">
        <span role="timer" aria-label="Rest time left" className="shrink-0 type-figure text-[32px] font-bold text-chalk">
          {minutes}:{String(seconds).padStart(2, '0')}
        </span>
        <p className="min-w-0 flex-1 text-sm leading-snug" aria-live="polite">
          <span className="block font-bold text-chalk">Rest</span>
          <span className="block text-ash line-clamp-2 break-words">{next}</span>
        </p>
        <Button variant="quiet" onClick={() => onDismiss?.()} aria-label="Skip rest" className="shrink-0 px-3 text-chalk">Skip</Button>
      </div>
    </div>
  );
}
