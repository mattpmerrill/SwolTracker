import { lazy, Suspense } from 'react';
import { Loader2 } from 'lucide-react';

// Opened from three places (the wrap-up card, the "Program complete" state, the overview), none of
// which should pay for it: the sheet, its model and its data hook are one chunk fetched on first open.
const ProgramReviewSheet = lazy(() => import('./ProgramReviewSheet'));

/**
 * Mounts the review sheet for `cycleId`. The cycle is looked up on every render, so the sheet sees
 * the program as it is now (for example with `reviewedAt` set once it has been marked reviewed).
 */
export default function ProgramReviewHost({ cycleId, cycles, userId, isOwner, onPlanNext, onClose }) {
  const cycle = cycleId ? cycles.find((candidate) => candidate.id === cycleId) : undefined;
  if (!cycle) return null;
  return (
    <Suspense
      fallback={(
        <div className="fixed inset-0 z-50 bg-zinc-950/60 flex items-center justify-center" role="status" aria-label="Loading program review">
          <Loader2 className="w-8 h-8 motion-safe:animate-spin text-orange-500" />
        </div>
      )}
    >
      <ProgramReviewSheet cycle={cycle} userId={userId} isOwner={isOwner} onPlanNext={onPlanNext} onClose={onClose} />
    </Suspense>
  );
}
