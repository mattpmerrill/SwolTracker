import { ChevronRight } from 'lucide-react';
import { FOCUS_RING } from '../ui/styles';

/** Workout-screen entry point for Chad, the in-app coach. A plain row, like the Coach Board's. */
export default function ChadEntry({ onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`w-full min-h-16 flex items-center gap-3 py-3 text-left border-t border-line hover:bg-raise transition-colors ${FOCUS_RING}`}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-chalk">Ask Chad</span>
        <span className="block text-sm text-ash">Answers now, in the app. You approve any edit.</span>
      </span>
      <ChevronRight aria-hidden="true" className="w-5 h-5 shrink-0 text-ash" />
    </button>
  );
}
