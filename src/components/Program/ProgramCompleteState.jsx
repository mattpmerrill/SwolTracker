import { useId } from 'react';
import { Flag } from 'lucide-react';

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';

/**
 * The workout screen of a week with nothing planned right after a program ended: it says the
 * program is done instead of "No Workout Planned Yet". Calm on purpose (no animation); the words
 * come from describeProgramComplete. A member sees who chooses the next program, not a button.
 */
export default function ProgramCompleteState({ model, onReview, onPlanNext }) {
  const titleId = useId();
  return (
    <section
      data-testid="program-complete"
      aria-labelledby={titleId}
      className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-5 py-8 text-center"
    >
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-orange-500/30 bg-orange-500/10">
        <Flag aria-hidden="true" className="h-6 w-6 text-orange-400" />
      </div>
      <h3 id={titleId} className="text-2xl font-bold text-white">{model.title}</h3>
      <p className="mt-1 text-base font-semibold text-orange-400">{model.programName}</p>
      {model.detail && <p className="text-xs text-zinc-400">{model.detail}</p>}
      <p className="mt-3 text-sm text-zinc-300">{model.resultLine}</p>

      <div className="mx-auto mt-6 flex max-w-xs flex-col gap-3">
        <button
          type="button"
          data-testid="program-review-open"
          onClick={(event) => onReview(event.currentTarget)}
          className={`min-h-12 rounded-xl bg-gradient-to-r from-orange-600 to-red-600 px-6 text-base font-semibold text-white hover:opacity-90 transition-opacity ${FOCUS_RING}`}
        >
          Review your program
        </button>
        {model.canPlanNext ? (
          <button
            type="button"
            onClick={onPlanNext}
            className={`min-h-12 rounded-xl border border-zinc-700 bg-zinc-800/60 px-6 text-base font-semibold text-zinc-100 hover:bg-zinc-800 ${FOCUS_RING}`}
          >
            Plan your next program
          </button>
        ) : (
          <p className="text-sm text-zinc-400">{model.memberNote}</p>
        )}
      </div>
    </section>
  );
}
