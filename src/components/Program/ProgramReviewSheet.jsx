import { useEffect, useId, useRef } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { useProgram } from '../../contexts';
import { describeChange } from '../../lib/liftBoard';
import { REVIEW_STATUS, useProgramReviewData } from '../../hooks/useProgramReviewData';
import Button from '../ui/Button';
import { FOCUS_RING } from '../ui/styles';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Section({ title, children }) {
  return (
    <section className="border-t border-line px-5 py-4">
      <h3 className="mb-3 text-[17px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

// The label comes first in the markup (a term, then its value) and is flipped under the number on
// screen, so a screen reader hears "Done, 7" while the eye reads "7, Done".
function Stat({ label, value }) {
  return (
    <div className="flex flex-col-reverse justify-end">
      <dt className="text-sm text-ash">{label}</dt>
      <dd className="type-figure text-[32px] leading-none font-bold mb-1">{value}</dd>
    </div>
  );
}

function To() {
  return (
    <>
      <span aria-hidden="true">{' \u2192 '}</span>
      <span className="sr-only"> to </span>
    </>
  );
}

// "+15 lb" / "-10 lb" / "no change": the sign is in the text, so color is never the only signal. A drop
// is warn, not stop: a lower estimate is information (a lighter block, a deload), not an error.
function Change({ change }) {
  const described = describeChange(change);
  const tone = { up: 'text-chalk', down: 'text-warn', flat: 'text-ash' }[described.direction];
  return <span className={`inline-block min-w-18 text-right font-semibold ${tone}`}>{described.text}</span>;
}

function Sessions({ review }) {
  const { sessions } = review;
  return (
    <Section title="Sessions">
      {/* Two by two on a phone: "Not logged" does not fit a quarter of the width, and a label that
          wraps in one tile pushes its number out of line with the others. */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-4">
        <Stat label="Done" value={sessions.done} />
        <Stat label="Skipped" value={sessions.skipped} />
        <Stat label={review.unaccountedLabel} value={sessions.unaccounted} />
        <Stat label="Adherence" value={sessions.adherencePct === null ? '\u2014' : `${sessions.adherencePct}%`} />
      </dl>
      {review.weeks.length > 0 && (
        <ul className="mt-4 space-y-3">
          {review.weeks.map((week) => (
            <li key={week.week}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="text-sm font-semibold">{week.label}</span>
                  {week.dateRange && <span className="ml-2 text-sm text-ash">{week.dateRange}</span>}
                </span>
                <span className="shrink-0 type-figure text-sm text-ash">
                  {week.planned === 0
                    ? 'Nothing planned'
                    : `${week.done} of ${week.planned} done${week.skipped > 0 ? `, ${week.skipped} skipped` : ''}`}
                </span>
              </div>
              {/* One segment per planned session, so a full week does not read as a divider. */}
              {week.planned > 0 && (
                <div aria-hidden="true" className="mt-1.5 flex gap-0.5">
                  {Array.from({ length: week.planned }, (_, i) => (
                    <span key={i} className={`h-1.5 flex-1 rounded-[1px] ${i < week.done ? 'bg-chalk' : 'bg-line'}`} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Lifts({ review }) {
  if (review.lifts.length === 0 && !review.liftsNote) return null;
  return (
    <Section title="Main lifts, estimated 1RM">
      {review.lifts.length > 0 ? (
        <>
          <p className="-mt-2 mb-3 text-sm text-ash">{review.liftsExplanation}</p>
          <ul className="space-y-3">
            {review.lifts.map((lift) => (
              <li key={lift.lift}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 break-words font-semibold">{lift.lift}</span>
                  <span className="shrink-0 type-figure text-sm">
                    {lift.firstE1rm}<To />{lift.lastE1rm} lb
                    <Change change={lift.change} />
                  </span>
                </div>
                <p className="text-sm text-ash">{lift.firstLabel} to {lift.lastLabel}</p>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-ash">{review.liftsNote}</p>
      )}
    </Section>
  );
}

function MaxChanges({ review }) {
  if (review.maxChanges.length === 0) return null;
  return (
    <Section title="Maxes updated">
      <ul className="space-y-2">
        {review.maxChanges.map((max) => (
          <li key={max.lift} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 break-words font-semibold">{max.lift}</span>
            <span className="shrink-0 type-figure">
              {max.from === null ? `Set at ${max.to} lb` : <>{max.from}<To />{max.to} lb</>}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function BlockScores({ review }) {
  if (review.blockScores.length === 0) return null;
  return (
    <Section title="Best scores">
      <ul className="space-y-2">
        {review.blockScores.map((block) => (
          <li key={block.key} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0">
              <span className="font-semibold">{block.label}</span>
              <span className="ml-2 text-sm text-ash">{block.type}</span>
              <span className="block text-sm text-ash">
                {block.weekLabel}{block.attempts > 1 ? `, best of ${block.attempts}` : ''}
              </span>
            </span>
            <span className="shrink-0 type-figure text-xl font-semibold">{block.score}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function SkippedDay({ review }) {
  if (!review.skippedDay) return null;
  return (
    <Section title="What got skipped">
      <p className="text-sm">{review.skippedDay.text}</p>
      {review.skippedDay.reasonText && <p className="mt-1 text-sm text-ash">{review.skippedDay.reasonText}</p>}
    </Section>
  );
}

/**
 * Looks back over one program: sessions, the main lifts, maxes and scores. Everything shown comes
 * from the model (buildProgramReview) read once when the sheet opens. A modal dialog like the
 * overview: Escape closes it, focus stays inside, the page behind does not scroll.
 */
export default function ProgramReviewSheet({ cycle, userId, isOwner, onPlanNext, onClose }) {
  const { workoutProgram, programStartDate, actualCurrentWeek, gymId, programCycles, applyProgramCycles } = useProgram();
  const { status, header, review, actions, retry } = useProgramReviewData({
    cycle,
    userId,
    gymId,
    workoutProgram,
    programStartDate,
    actualCurrentWeek,
    isOwner,
    programCycles,
    applyProgramCycles,
  });

  const titleId = useId();
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const showFooter = actions.planNext || actions.memberNote;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-ground/80" onClick={() => onClose()} aria-hidden="true" />
      <div
        ref={dialogRef}
        data-testid="program-review-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex flex-col w-full max-w-lg max-h-[92dvh] overflow-hidden bg-raise border border-line rounded-t-sheet sm:rounded-sheet"
      >
        <div className="flex items-start justify-between gap-3 pl-5 pr-3 py-3 border-b border-line shrink-0">
          <div className="min-w-0">
            <h2 id={titleId} className="type-title text-xl">{header.title}</h2>
            <p className="mt-1 font-semibold break-words">{header.programName}</p>
            {header.goal && <p className="text-sm">{header.goal}</p>}
            <p className="text-sm text-ash">
              {[header.dateRange, header.scopeLabel].filter(Boolean).join(' \u00b7 ')}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => onClose()}
            aria-label="Close"
            className={`shrink-0 flex items-center justify-center w-11 h-11 rounded-control text-ash hover:text-chalk hover:bg-raise-2 ${FOCUS_RING}`}
          >
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {status === REVIEW_STATUS.LOADING && (
            <div role="status" className="flex items-center justify-center gap-3 py-12 text-sm text-ash">
              <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" />
              Reading your training...
            </div>
          )}

          {status === REVIEW_STATUS.ERROR && (
            <div role="alert" className="px-5 py-10 text-center">
              <p className="text-xl font-semibold">The review could not be loaded</p>
              <p className="mt-1 text-sm text-ash text-balance">Check your connection and try again. Nothing was changed.</p>
              <Button onClick={retry} className="mt-4">
                <RefreshCw aria-hidden="true" className="w-4 h-4" />
                Try again
              </Button>
            </div>
          )}

          {status === REVIEW_STATUS.READY && review && (
            <>
              <div className="px-5 py-4">
                <p className="type-title text-[25px]">{review.headline}</p>
                {review.lines.map((line) => <p key={line} className="mt-2 text-sm text-ash">{line}</p>)}
              </div>
              <Sessions review={review} />
              <Lifts review={review} />
              <MaxChanges review={review} />
              <BlockScores review={review} />
              <SkippedDay review={review} />
              {review.notes.map((note) => <p key={note} className="px-5 py-2 text-sm text-ash">{note}</p>)}
            </>
          )}
        </div>

        {showFooter && (
          <div className="shrink-0 border-t border-line px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
            {actions.planNext ? (
              <Button variant="primary" onClick={() => onPlanNext({ cycle, review })} className="w-full">
                Plan your next program
              </Button>
            ) : (
              <p className="text-sm text-ash">{actions.memberNote}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
