import { useState } from 'react';
import Button from '../ui/Button';
import { FOCUS_RING } from '../ui/styles';

const SKIP_REASONS = [
  { id: 'life', label: 'Life' },
  { id: 'travel', label: 'Travel' },
  { id: 'illness', label: 'Illness' },
  { id: 'injury', label: 'Injury' },
  { id: 'rest', label: 'Rest' },
];

/** A quiet "Skip this day" that opens the reasons. */
export default function SkipDay({ onMarkMissed, className = '' }) {
  const [open, setOpen] = useState(false);

  const skip = async (reason) => {
    const ok = await onMarkMissed?.(reason);
    if (ok !== false) setOpen(false);
  };

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`min-h-11 text-sm text-ash hover:text-chalk underline underline-offset-4 rounded-control ${FOCUS_RING}`}
      >
        {open ? 'Cancel skip' : 'Skip this day'}
      </button>
      {open && (
        <div className="pb-2">
          <p className="text-sm text-ash mb-2">Why? Optional, it helps your next program.</p>
          <div className="flex flex-wrap gap-2">
            {SKIP_REASONS.map((r) => (
              <Button key={r.id} onClick={() => skip(r.id)} className="min-h-11 px-4 text-sm">{r.label}</Button>
            ))}
            <Button onClick={() => skip(null)} className="min-h-11 px-4 text-sm">Just skip</Button>
          </div>
        </div>
      )}
    </div>
  );
}
