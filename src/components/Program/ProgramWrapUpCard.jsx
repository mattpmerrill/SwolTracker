import { Flag } from 'lucide-react';

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';

/**
 * Shown in a program's final week once it is wrapping up. The words come from describeWrapUpCard.
 * Until the review has been opened it is a full card with one clear button; afterwards it shrinks
 * to a single row, so the review stays one tap away without asking for attention again.
 *
 * The button keeps one place in the tree in both forms (children stay in the same slots, only their
 * classes and contents change). Opening the review is what makes the card quiet, and the button
 * that opened it must survive that, or focus has nowhere to return to when the sheet closes.
 */
export default function ProgramWrapUpCard({ model, onReview }) {
  const { quiet } = model;
  return (
    <section
      data-testid="program-wrapup-card"
      aria-label={model.eyebrow}
      className={quiet
        ? 'flex items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3'
        : 'rounded-2xl border border-orange-500/30 bg-gradient-to-br from-orange-500/10 via-zinc-900 to-zinc-900 p-4'}
    >
      {quiet ? (
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{model.programName}</p>
          <p className="text-xs text-zinc-400">{model.badge}</p>
        </div>
      ) : (
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-orange-500 to-red-500 flex items-center justify-center shrink-0">
            <Flag aria-hidden="true" className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-orange-400">{model.eyebrow}</p>
            <h3 className="text-base font-bold text-white leading-tight">{model.programName}</h3>
            <p className="mt-1 inline-block rounded-full border border-orange-500/40 px-2 py-0.5 text-xs font-medium text-orange-300">
              {model.badge}
            </p>
          </div>
        </div>
      )}
      {model.body ? <p className="mt-3 text-sm text-zinc-300">{model.body}</p> : null}
      <div className={quiet ? 'shrink-0' : 'mt-4'}>
        <button
          type="button"
          data-testid="program-review-open"
          onClick={(event) => onReview(event.currentTarget)}
          className={`${quiet
            ? 'min-h-11 px-4 rounded-xl border border-zinc-700 bg-zinc-800/60 text-sm font-semibold text-orange-300 hover:bg-zinc-800 hover:text-orange-200'
            : 'w-full min-h-12 rounded-xl bg-gradient-to-r from-orange-600 to-red-600 text-base font-semibold text-white hover:opacity-90 transition-opacity'} ${FOCUS_RING}`}
        >
          {model.buttonLabel}
        </button>
      </div>
    </section>
  );
}
