import { useEffect, useId, useRef } from 'react';
import { ArrowDown, ArrowUp, Loader2, RefreshCw, X } from 'lucide-react';
import { useProgram } from '../../contexts';
import { REVIEW_STATUS, useProgramReviewData } from '../../hooks/useProgramReviewData';

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Section({ title, children }) {
  return (
    <section className="rounded-2xl bg-zinc-950/60 border border-zinc-800 p-4">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">{title}</h3>
      {children}
    </section>
  );
}

// The label comes first in the markup (a term, then its value) and is flipped under the number on
// screen, so a screen reader hears "Done, 7" while the eye reads "7, Done".
function Stat({ label, value }) {
  return (
    <div className="flex flex-col-reverse rounded-xl bg-zinc-800/60 border border-zinc-700/40 px-2 py-2 text-center">
      <dt className="text-[11px] uppercase tracking-wide text-zinc-400">{label}</dt>
      <dd className="text-lg font-bold text-white">{value}</dd>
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

// "+15 lb" / "-10 lb" / "no change": the sign is in the text and an arrow sits beside it, so color is
// never the only signal. A drop is amber, not red: a lower estimate is information (a lighter block, a
// deload), not an error.
function Change({ change }) {
  if (change === 0) return <span className="ml-2 font-semibold text-zinc-300">No change</span>;
  const up = change > 0;
  const Arrow = up ? ArrowUp : ArrowDown;
  return (
    <span className={`ml-2 inline-flex items-center gap-0.5 font-semibold ${up ? 'text-green-400' : 'text-amber-300'}`}>
      <Arrow aria-hidden="true" className="w-3.5 h-3.5" />
      {up ? `+${change} lb` : `\u2212${-change} lb`}
    </span>
  );
}

function Sessions({ review }) {
  const { sessions } = review;
  return (
    <Section title="Sessions">
      {/* Two by two on a phone: "Not logged" does not fit a quarter of the width, and a label that
          wraps in one tile pushes its number out of line with the others. */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                  <span className="text-sm font-semibold text-white">{week.label}</span>
                  {week.dateRange && <span className="ml-2 text-xs text-zinc-400">{week.dateRange}</span>}
                </span>
                <span className="shrink-0 text-xs text-zinc-300">
                  {week.planned === 0
                    ? 'Nothing planned'
                    : `${week.done} of ${week.planned} done${week.skipped > 0 ? `, ${week.skipped} skipped` : ''}`}
                </span>
              </div>
              {week.planned > 0 && (
                <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-zinc-700 overflow-hidden">
                  <div className="h-full rounded-full bg-green-400" style={{ width: `${Math.round(week.fraction * 100)}%` }} />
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
          <p className="-mt-1 mb-3 text-xs text-zinc-400">{review.liftsExplanation}</p>
          <ul className="space-y-3">
            {review.lifts.map((lift) => (
              <li key={lift.lift}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-sm font-semibold text-white">{lift.lift}</span>
                  <span className="shrink-0 text-sm text-zinc-200">
                    {lift.firstE1rm}<To />{lift.lastE1rm} lb
                    <Change change={lift.change} />
                  </span>
                </div>
                <p className="text-xs text-zinc-400">{lift.firstLabel} to {lift.lastLabel}</p>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-zinc-400">{review.liftsNote}</p>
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
            <span className="min-w-0 truncate font-semibold text-white">{max.lift}</span>
            <span className="shrink-0 text-zinc-200">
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
              <span className="font-semibold text-white">{block.label}</span>
              <span className="ml-2 text-xs text-zinc-400">{block.type}</span>
              <span className="block text-xs text-zinc-400">
                {block.weekLabel}{block.attempts > 1 ? `, best of ${block.attempts}` : ''}
              </span>
            </span>
            <span className="shrink-0 text-zinc-200">{block.score}</span>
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
      <p className="text-sm text-zinc-200">{review.skippedDay.text}</p>
      {review.skippedDay.reasonText && <p className="mt-1 text-sm text-zinc-400">{review.skippedDay.reasonText}</p>}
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
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => onClose()} aria-hidden="true" />
      <div
        ref={dialogRef}
        data-testid="program-review-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex flex-col w-full max-w-lg max-h-[92dvh] bg-zinc-900 rounded-t-3xl sm:rounded-3xl border border-zinc-700/50 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-zinc-800 shrink-0">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-bold text-white">{header.title}</h2>
            <p className="truncate text-sm font-semibold text-orange-400">{header.programName}</p>
            {header.goal && <p className="text-xs text-zinc-300">{header.goal}</p>}
            <p className="text-xs text-zinc-400">
              {[header.dateRange, header.scopeLabel].filter(Boolean).join(' \u00b7 ')}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => onClose()}
            aria-label="Close"
            className={`shrink-0 flex items-center justify-center w-11 h-11 -mr-2 -mt-1 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors ${FOCUS_RING}`}
          >
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-4 space-y-3">
          {status === REVIEW_STATUS.LOADING && (
            <div role="status" className="flex items-center justify-center gap-3 py-12 text-sm text-zinc-300">
              <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin text-orange-500" />
              Reading your training...
            </div>
          )}

          {status === REVIEW_STATUS.ERROR && (
            <div role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-center">
              <p className="text-sm font-semibold text-white">The review could not be loaded</p>
              <p className="mt-1 text-sm text-zinc-300 text-balance">Check your connection and try again. Nothing was changed.</p>
              <button
                type="button"
                onClick={retry}
                className={`mt-3 inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-xl bg-zinc-800 text-sm font-semibold text-white hover:bg-zinc-700 ${FOCUS_RING}`}
              >
                <RefreshCw aria-hidden="true" className="w-4 h-4" />
                Try again
              </button>
            </div>
          )}

          {status === REVIEW_STATUS.READY && review && (
            <>
              <div className="px-1">
                <p className="text-xl font-bold text-white">{review.headline}</p>
                {review.lines.map((line) => <p key={line} className="mt-1 text-sm text-zinc-300">{line}</p>)}
              </div>
              <Sessions review={review} />
              <Lifts review={review} />
              <MaxChanges review={review} />
              <BlockScores review={review} />
              <SkippedDay review={review} />
              {review.notes.map((note) => <p key={note} className="px-1 text-xs text-zinc-400">{note}</p>)}
            </>
          )}
        </div>

        {showFooter && (
          <div className="shrink-0 border-t border-zinc-800 px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
            {actions.planNext ? (
              <button
                type="button"
                onClick={() => onPlanNext({ cycle, review })}
                className={`w-full min-h-12 rounded-xl bg-gradient-to-r from-orange-600 to-red-600 text-base font-semibold text-white hover:opacity-90 transition-opacity ${FOCUS_RING}`}
              >
                Plan your next program
              </button>
            ) : (
              <p className="text-sm text-zinc-300">{actions.memberNote}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
