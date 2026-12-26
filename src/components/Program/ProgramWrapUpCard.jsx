import { BUTTON, FOCUS_RING } from '../ui/styles';

/**
 * Shown in a program's final week once it is wrapping up. The words come from describeWrapUpCard.
 * Until the review has been opened it is a full block with one clear button; afterwards it shrinks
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
      className={`border-y border-line ${quiet ? 'flex items-center gap-3 py-3' : 'py-4'}`}
    >
      <div className={quiet ? 'min-w-0 flex-1' : 'min-w-0'}>
        {quiet
          ? <p className="truncate font-semibold">{model.programName}</p>
          : <h3 className="text-xl font-bold leading-tight break-words">{model.programName}</h3>}
        <p className="text-sm text-ash">{model.badge}</p>
      </div>
      {model.body ? <p className="mt-2 max-w-prose text-sm">{model.body}</p> : null}
      <div className={quiet ? 'shrink-0' : 'mt-3'}>
        <button
          type="button"
          data-testid="program-review-open"
          onClick={(event) => onReview(event.currentTarget)}
          className={quiet
            ? `min-h-11 px-4 rounded-control border border-edge text-sm font-semibold hover:bg-raise-2 ${FOCUS_RING}`
            : `w-full sm:w-auto ${BUTTON.secondary}`}
        >
          {model.buttonLabel}
        </button>
      </div>
    </section>
  );
}
