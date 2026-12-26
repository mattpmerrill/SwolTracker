import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { FOCUS_RING } from '../ui/styles';

/**
 * The coach's notes for the day. Open until the lifter logs a first set, then
 * collapsed so the sets get the screen; a tap on the header overrides either way.
 * The parent keys this by week and day so the override resets when the day changes.
 */
export default function CoachNotesCard({ notes, hasLoggedSet = false }) {
  const [userOpen, setUserOpen] = useState(null);
  const bodyId = useId();
  const open = userOpen ?? !hasLoggedSet;

  if (!notes) return null;

  return (
    <section className="-mx-5 px-5 border-t border-b border-line" aria-label="Coach's notes">
      <h3>
        <button
          type="button"
          onClick={() => setUserOpen(!open)}
          aria-expanded={open}
          aria-controls={bodyId}
          className={`w-full min-h-12 flex items-center justify-between gap-3 text-left ${FOCUS_RING}`}
        >
          <span className="text-base font-semibold text-chalk">Coach&apos;s notes</span>
          <span className="w-11 flex justify-center">
            <ChevronDown
              className={`w-5 h-5 text-ash motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </span>
        </button>
      </h3>
      {open && (
        <div id={bodyId} className="pb-3">
          <p className="text-sm text-ash leading-relaxed whitespace-pre-line break-words">{notes}</p>
        </div>
      )}
    </section>
  );
}
