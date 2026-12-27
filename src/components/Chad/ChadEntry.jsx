import { ArrowUp } from 'lucide-react';
import ChadMark from './ChadMark';
import { FOCUS_RING } from '../ui/styles';

/**
 * Workout-screen entry point for Chad, the in-app AI coach. It is drawn as a chat waiting for a
 * message, not as a row like the Coach Board's: a lifter should see that it answers questions.
 */
export default function ChadEntry({ onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`group mb-4 w-full rounded-sheet border border-chad/50 bg-raise p-4 text-left hover:border-chad transition-colors ${FOCUS_RING}`}
    >
      <span className="flex items-center gap-3">
        <ChadMark />
        <span className="min-w-0 flex-1">
          <span className="block type-title text-xl text-chalk">Ask Chad</span>
          <span className="block mt-0.5 text-sm font-semibold text-chad">Your AI coach</span>
        </span>
      </span>
      <span className="block mt-3 text-sm text-ash text-pretty">
        Chad reads your program, maxes and logged sets, then answers or suggests a change. You approve every edit.
      </span>
      <span aria-hidden="true" className="mt-3 flex min-h-12 items-center justify-between gap-3 rounded-control border border-edge bg-ground pl-3 pr-1.5 text-base text-ash">
        <span className="min-w-0 truncate">Which lifts are stalling?</span>
        <span className="flex w-9 h-9 shrink-0 items-center justify-center rounded-thumb bg-chad text-chad-ink"><ArrowUp className="w-5 h-5" /></span>
      </span>
    </button>
  );
}
