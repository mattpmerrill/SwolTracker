import { useEffect, useRef } from 'react';
import { Check, Undo2 } from 'lucide-react';
import SkipDay from './SkipDay';
import SetLedger from './SetLedger';
import Button from '../ui/Button';
import { FOCUS_RING } from '../ui/styles';
import DayMark from '../ui/DayMark';
import { finishSummary, setCountLabel, splitFocus } from '../../utils/sessionView';

/**
 * The session: title, focus detail, sets done and the set ledger, plus the state of a day that is
 * completed or skipped and, until something is logged, the quiet way to skip it. `justFinished` is true
 * when the lifter finished it just now: the result animates in and takes focus from the button that went.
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
  justFinished = false,
  weekDone = 0,
  weekPlanned = 0,
  canSkip = false,
  onToggleComplete,
  onMarkMissed,
  onClearMissed,
  onSkipOpenChange,
}) {
  const resultRef = useRef(null);
  const showResult = justFinished && isWorkoutComplete;
  useEffect(() => {
    if (!showResult) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    resultRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [showResult]);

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

      {training && !isWorkoutMissed && isWorkoutComplete && !isWorkoutPartial && (
        <div
          ref={resultRef}
          tabIndex={-1}
          data-testid="workout-complete"
          className={`mt-4 flex items-center gap-3 rounded-control bg-done text-done-ink py-3.5 pl-4 pr-2 outline-none ${showResult ? 'motion-safe:animate-finish' : ''}`}
        >
          <Check aria-hidden="true" className="w-7 h-7 shrink-0" strokeWidth={3} />
          <div className="min-w-0 flex-1">
            <p className="type-title text-lg">Workout complete</p>
            <p className="mt-1 text-sm font-medium type-figure">{finishSummary({ ledger, weekDone, weekPlanned })}</p>
          </div>
          <button
            type="button"
            onClick={() => onToggleComplete(true)}
            aria-label="Workout complete, edit"
            className={`shrink-0 min-h-11 px-2 rounded-control text-base font-semibold underline underline-offset-4 ${FOCUS_RING} focus-visible:outline-done-ink!`}
          >
            Edit
          </button>
        </div>
      )}

      {training && !isWorkoutMissed && isWorkoutComplete && isWorkoutPartial && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p ref={resultRef} tabIndex={-1} className="min-w-0 flex items-center gap-2 text-base font-semibold text-chalk outline-none">
            <DayMark state="partial" className="w-5 h-5 shrink-0" />
            Partial workout
          </p>
          <Button onClick={() => onToggleComplete(true)} aria-label="Partial workout, edit" className="shrink-0">Edit</Button>
        </div>
      )}
    </header>
  );
}
