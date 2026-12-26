import { useId } from 'react';
import { BUTTON } from '../ui/styles';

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
      className="mt-6 max-w-xl border-y border-line py-6"
    >
      <h3 id={titleId} className="type-title text-[32px]">{model.title}</h3>
      <p className="mt-2 text-xl font-semibold break-words">{model.programName}</p>
      {model.detail && <p className="text-sm text-ash">{model.detail}</p>}
      <p className="type-figure mt-5 text-[25px] font-bold">{model.resultLine}</p>

      <div className="mt-6 flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          data-testid="program-review-open"
          onClick={(event) => onReview(event.currentTarget)}
          className={BUTTON.primary}
        >
          Review your program
        </button>
        {model.canPlanNext ? (
          <button type="button" onClick={onPlanNext} className={BUTTON.secondary}>
            Plan your next program
          </button>
        ) : (
          <p className="text-sm text-ash">{model.memberNote}</p>
        )}
      </div>
    </section>
  );
}
