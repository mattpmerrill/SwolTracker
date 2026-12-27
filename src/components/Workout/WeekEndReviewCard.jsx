import { X } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';

/**
 * Phase 3.7 — proactive week-end continuity card.
 * Surfaces when the next week has no program and the current week is
 * wrapping up; opens the Review + Generate flow for the next week.
 */
export default function WeekEndReviewCard({
  nextWeekRange,
  summary,
  overloadCount = 0,
  hasAgentKey = false,
  onReviewAndGenerate,
  onAskCoach,
  onDismiss,
}) {
  if (!summary) return null;

  const { completedDays, missedDays, remainingDays, scheduledDays } = summary;

  return (
    <section aria-label="Week-end review" className="pt-4 border-t border-line">
      <div className="flex items-start justify-between gap-3">
        <h3 className="type-title text-xl text-chalk">Plan next week</h3>
        {onDismiss && (
          <IconButton label="Dismiss week-end review" onClick={onDismiss} className="-mr-2.5 -mt-2.5">
            <X aria-hidden="true" className="w-5 h-5" />
          </IconButton>
        )}
      </div>

      <p className="text-sm text-ash">
        This week is wrapping up and next week{nextWeekRange ? ` (${nextWeekRange})` : ''} has
        no program yet. Review what you trained, then plan the next one with that context.
      </p>

      <p className="mt-2 text-base text-chalk type-figure">
        {completedDays.length} done, <span className={missedDays.length ? 'text-warn' : ''}>{missedDays.length} skipped</span>, {remainingDays.length} left
      </p>
      <p className="text-sm text-ash">
        {scheduledDays.length} training day{scheduledDays.length === 1 ? '' : 's'} scheduled this week
        {overloadCount > 0 ? `, ${overloadCount} overload signal${overloadCount === 1 ? '' : 's'} ready for the coach` : ''}
      </p>

      {missedDays.length > 0 && (
        <p className="mt-1 text-sm text-warn">Skipped: {missedDays.join(', ')}. The plan will take these into account.</p>
      )}

      <Button onClick={hasAgentKey ? onAskCoach : onReviewAndGenerate} className="w-full mt-3">
        {hasAgentKey ? 'Ask your coach to plan next week' : 'Review + Generate next week'}
      </Button>

      {overloadCount > 0 && (
        <p className="mt-2 text-sm text-ash text-center">
          {hasAgentKey
            ? 'Overload signals go in the note to your coach'
            : 'Progressive overload recs load in the review step'}
        </p>
      )}
    </section>
  );
}
