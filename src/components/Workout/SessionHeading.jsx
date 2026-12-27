import { Check, Undo2 } from 'lucide-react';
import SkipDay from './SkipDay';
import SetLedger from './SetLedger';
import Button from '../ui/Button';
import { setCountLabel, splitFocus } from '../../utils/sessionView';

/**
 * The session: title, focus detail, sets done and the set ledger, plus the state of a day that is
 * completed or skipped and, until something is logged, the quiet way to skip it.
 */
export default function SessionHeading({
  currentDay,
  isViewingToday = false,
  workout,
  ledger,
  isWorkoutComplete,
  isWorkoutPartial = false,
  isWorkoutMissed = false,
  missedReason = null,
  canSkip = false,
  onToggleComplete,
  onMarkMissed,
  onClearMissed,
  onSkipOpenChange,
}) {
  if (!workout) return null;

  const { title, detail } = splitFocus(workout.focus);
  const training = workout.focus !== 'Rest Day';

  return (
    <header className="mb-3">
      {/* One wrapping row, so the skip reasons (order-last) open under the ledger. */}
      <div className="flex flex-wrap items-start gap-x-3">
        <h2 className="flex-1 min-w-0 type-title text-[32px] text-chalk break-words">
          <span className="sr-only">{isViewingToday ? `Today, ${currentDay}: ` : `${currentDay}: `}</span>
          {title || currentDay}
        </h2>
        {canSkip && <SkipDay onMarkMissed={onMarkMissed} onOpenChange={onSkipOpenChange} className="-my-[5px]" />}
        <p className="basis-full mt-0.5 flex items-baseline justify-between gap-3 text-[15px] text-ash">
          <span className="min-w-0 break-words">{detail}</span>
          {training && ledger.total > 0 && <span className="shrink-0 type-figure">{setCountLabel(ledger)}</span>}
        </p>
        {training && <div className="basis-full"><SetLedger ledger={ledger} /></div>}
      </div>

      {training && isWorkoutMissed && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="min-w-0 text-base font-semibold text-warn">Skipped{missedReason ? `: ${missedReason}` : ''}</p>
          <Button variant="primary" onClick={() => onClearMissed?.()} className="shrink-0">
            <Undo2 aria-hidden="true" className="w-4 h-4" />
            Undo skip
          </Button>
        </div>
      )}

      {training && !isWorkoutMissed && isWorkoutComplete && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="min-w-0 flex items-center gap-2 text-base font-semibold text-chalk">
            <Check aria-hidden="true" className="w-5 h-5 shrink-0" />
            {isWorkoutPartial ? 'Partial workout' : 'Workout complete'}
          </p>
          <Button
            onClick={() => onToggleComplete(true)}
            aria-label={`${isWorkoutPartial ? 'Partial workout' : 'Workout complete'}, edit`}
            className="shrink-0"
          >
            Edit
          </Button>
        </div>
      )}
    </header>
  );
}
