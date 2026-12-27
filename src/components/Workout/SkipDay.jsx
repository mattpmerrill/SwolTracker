import { useEffect, useState } from 'react';
import Button from '../ui/Button';
import { FOCUS_RING } from '../ui/styles';

const SKIP_REASONS = [
  { id: 'life', label: 'Life' },
  { id: 'travel', label: 'Travel' },
  { id: 'illness', label: 'Illness' },
  { id: 'injury', label: 'Injury' },
  { id: 'rest', label: 'Rest' },
];

/**
 * A quiet "Skip this day" that opens the reasons. It renders the trigger and the panel as siblings,
 * so in a wrapping flex row the trigger can sit beside the title (and vanish after the first logged
 * set without moving the sets) while the panel takes its own line.
 * `onOpenChange` lets the screen step the workout back while the reasons are open.
 */
export default function SkipDay({ onMarkMissed, onOpenChange, className = '' }) {
  const [open, setOpen] = useState(false);

  // The cleanup covers the control going away while open (a set logged under it).
  useEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [open, onOpenChange]);

  const skip = async (reason) => {
    const ok = await onMarkMissed?.(reason);
    if (ok !== false) setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`shrink-0 min-h-11 text-sm text-ash hover:text-chalk underline underline-offset-4 rounded-control ${FOCUS_RING} ${className}`}
      >
        {open ? 'Cancel skip' : 'Skip this day'}
      </button>
      {open && (
        <div className="order-last basis-full pt-3 pb-1">
          <p className="text-sm text-ash mb-2">Why? Optional, it helps your next program.</p>
          <div className="flex flex-wrap gap-2">
            {SKIP_REASONS.map((r) => (
              <Button key={r.id} onClick={() => skip(r.id)} className="min-h-11 px-4 text-sm">{r.label}</Button>
            ))}
            <Button onClick={() => skip(null)} className="min-h-11 px-4 text-sm">Just skip</Button>
          </div>
        </div>
      )}
    </>
  );
}
