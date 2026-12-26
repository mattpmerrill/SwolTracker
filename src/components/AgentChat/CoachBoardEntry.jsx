import { ChevronRight } from 'lucide-react';
import { FOCUS_RING } from '../ui/styles';

/**
 * Always-visible Coach Board entry on the workout surface (Phase 3.5).
 * Not FAB-only — lives in the primary workout stack.
 */
export default function CoachBoardEntry({
  hasUnread = false,
  hasLatestNote = false,
  onOpen,
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`w-full min-h-16 flex items-center gap-3 py-3 text-left border-t border-line hover:bg-raise transition-colors ${FOCUS_RING}`}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="text-base font-semibold text-chalk">Coach Board</span>
          {hasUnread && (
            <span className="flex items-center gap-1.5 text-sm font-semibold text-chalk">
              <span aria-hidden="true" className="w-2 h-2 rounded-full bg-chalk" />
              New
            </span>
          )}
        </span>
        <span className="block text-sm text-ash">
          {hasLatestNote
            ? 'Your own agent’s reviews and notes. It answers later.'
            : 'Leave a note for your own agent. It answers later.'}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="w-5 h-5 shrink-0 text-ash" />
    </button>
  );
}
