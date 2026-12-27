import { lazyWithBoundary } from '../lazyWithBoundary';

// Opened from three places (the wrap-up card, the "Program complete" state, the overview), none of
// which should pay for it: the sheet, its model and its data hook are one chunk fetched on first open.
const ProgramReviewSheet = lazyWithBoundary(() => import('./ProgramReviewSheet'), 'Program review');

/**
 * Mounts the review sheet for `cycleId`. The cycle is looked up on every render, so the sheet sees
 * the program as it is now (for example with `reviewedAt` set once it has been marked reviewed).
 */
export default function ProgramReviewHost({ cycleId, cycles, userId, isOwner, onPlanNext, onClose }) {
  const cycle = cycleId ? cycles.find((candidate) => candidate.id === cycleId) : undefined;
  if (!cycle) return null;
  return <ProgramReviewSheet cycle={cycle} userId={userId} isOwner={isOwner} onPlanNext={onPlanNext} onClose={onClose} />;
}
