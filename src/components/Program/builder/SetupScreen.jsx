import { useId } from 'react';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { describeFollows, describeProgramDates, isShortRequest, notesLimit, setupTitle } from '../../../lib/programBuilderFlow';
import { FIELD, FOCUS_RING, ICON_BUTTON, PRIMARY_BUTTON, QUIET_BUTTON, SCREEN_HEADING } from './styles';

const DIRECTIONS = [
  { value: 'build_on', label: 'Build on it', hint: 'Same goal, heavier, fresh accessory work' },
  { value: 'change_focus', label: 'Change focus', hint: 'A new goal' },
  { value: 'deload_first', label: 'Deload first', hint: 'An easy first week, then build' },
];

const OPTION_ROW = 'flex min-h-14 cursor-pointer items-center gap-3 border-b border-line py-2 hover:bg-raise has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-chalk';

function RadioMark({ checked }) {
  return (
    <span aria-hidden="true" className={`h-5 w-5 shrink-0 rounded-full border inline-flex items-center justify-center ${checked ? 'border-chalk' : 'border-edge'}`}>
      {checked && <span className="h-2.5 w-2.5 rounded-full bg-chalk" />}
    </span>
  );
}

function Direction({ brief, onChange }) {
  const name = useId();
  return (
    <fieldset>
      <legend className="w-full text-sm font-semibold text-chalk pb-1 border-b border-line">What comes next</legend>
      {DIRECTIONS.map((option) => {
        const checked = brief.direction === option.value;
        return (
          <label key={option.value} className={OPTION_ROW}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={checked}
              onChange={() => onChange({ direction: option.value })}
              className="sr-only"
            />
            <RadioMark checked={checked} />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-chalk">{option.label}</span>
              <span className="block text-sm text-ash">{option.hint}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

// Shown only when the program could start on a Monday that has already passed (see describeStartChoice).
function StartChoice({ choice, brief, onChange }) {
  const name = useId();
  return (
    <fieldset data-testid="builder-start-choice">
      <legend className="w-full text-sm font-semibold text-chalk pb-1 border-b border-line">Start</legend>
      {choice.options.map((option) => {
        const checked = brief.startWeek === option.startWeek;
        return (
          <label key={option.key} className={OPTION_ROW}>
            <input
              type="radio"
              name={name}
              value={option.key}
              checked={checked}
              onChange={() => onChange({ startWeek: option.startWeek })}
              className="sr-only"
            />
            <RadioMark checked={checked} />
            <span className="min-w-0 text-base font-semibold text-chalk">{option.label}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

function Length({ brief, programStartDate, onChange }) {
  const dates = describeProgramDates({ programStartDate, startWeek: brief.startWeek, weekCount: brief.weekCount });
  const step = (delta) => onChange({ weekCount: brief.weekCount + delta });
  return (
    <div>
      <p id="builder-length-label" className="text-sm font-semibold text-chalk mb-2">Length</p>
      <div className="flex items-center gap-3" role="group" aria-labelledby="builder-length-label">
        <button type="button" className={ICON_BUTTON} onClick={() => step(-1)} disabled={brief.weekCount <= 1} aria-label="One week fewer">
          <Minus aria-hidden="true" className="w-5 h-5" />
        </button>
        <output data-testid="builder-length" aria-live="polite" className="min-w-24 text-center text-xl font-semibold text-chalk type-figure">
          {brief.weekCount} {brief.weekCount === 1 ? 'week' : 'weeks'}
        </output>
        <button type="button" className={ICON_BUTTON} onClick={() => step(1)} disabled={brief.weekCount >= 12} aria-label="One week more">
          <Plus aria-hidden="true" className="w-5 h-5" />
        </button>
      </div>
      {dates && <p className="mt-2 text-sm text-ash">{dates}</p>}
    </div>
  );
}

function CoachInputs({ items, onOpenProfile }) {
  return (
    <details className="group border-y border-line">
      <summary className={`flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 text-base font-semibold text-chalk ${FOCUS_RING}`}>
        What the coach will use
        <ChevronDown aria-hidden="true" className="w-4 h-4 text-ash transition-transform motion-reduce:transition-none group-open:rotate-180" />
      </summary>
      <dl className="space-y-2 pb-4">
        {items.map((item) => (
          <div key={item.key} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
            <dt className="text-ash">{item.label}</dt>
            <dd className={`text-right ${item.missing ? 'text-warn' : 'text-chalk'}`}>
              {item.value}
              {item.missing && (
                // On its own line and a full touch target: a link-sized button is too small to hit on a phone.
                <button type="button" onClick={onOpenProfile} className={`${QUIET_BUTTON} flex ml-auto -mr-5`}>
                  Set in your profile
                </button>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/**
 * The request: what comes next, how long, any notes. Everything it shows comes from the builder
 * hook (the words and the checks are decided in programBuilderFlow.js).
 */
export default function SetupScreen({ builder, programStartDate, headingRef, onOpenProfile }) {
  const { state, previousProgram, startChoice, coachInputs, problems, actions } = builder;
  const { brief, retained } = state;
  const short = isShortRequest(brief);
  const goalId = useId();
  const goalErrorId = useId();
  const notesId = useId();
  const notesHelpId = useId();
  const limit = notesLimit();
  const showChoices = previousProgram && !short;
  const follows = describeFollows(previousProgram);

  return (
    <div className="space-y-6">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>{setupTitle(brief, startChoice, builder.firstProgram)}</h2>
        {follows && (
          <p className="mt-2 text-base text-ash">
            After <span className="font-semibold text-chalk">{follows.name}</span>
            {follows.goal ? `, goal: ${follows.goal}` : ''}
          </p>
        )}
        {builder.firstProgram && !follows && (
          <p className="mt-2 text-base text-ash">
            Written from your profile, your equipment and any notes below. You read it before it is saved.
          </p>
        )}
        {retained && (
          <button type="button" onClick={actions.backToPreview} className={`mt-2 ${QUIET_BUTTON} -ml-5`}>
            Back to the program I wrote
          </button>
        )}
      </div>

      {showChoices && <Direction brief={brief} onChange={actions.editBrief} />}

      {showChoices && brief.direction === 'change_focus' && (
        <div>
          <label htmlFor={goalId} className="block text-sm font-semibold text-chalk mb-2">What is the new program for?</label>
          <input
            id={goalId}
            type="text"
            value={brief.goal}
            onChange={(event) => actions.editBrief({ goal: event.target.value })}
            placeholder="For example: run a 5k, or a bigger bench"
            aria-invalid={problems.goal ? 'true' : undefined}
            aria-describedby={problems.goal ? goalErrorId : undefined}
            className={FIELD}
          />
          {problems.goal && <p id={goalErrorId} className="mt-1 text-sm text-warn">{problems.goal}</p>}
        </div>
      )}

      {startChoice && <StartChoice choice={startChoice} brief={brief} onChange={actions.editBrief} />}

      <Length brief={brief} programStartDate={programStartDate} onChange={actions.editBrief} />

      <div>
        <label htmlFor={notesId} className="block text-sm font-semibold text-chalk mb-2">Notes for the coach (optional)</label>
        <textarea
          id={notesId}
          rows={3}
          value={brief.notes}
          onChange={(event) => actions.editBrief({ notes: event.target.value })}
          placeholder="An injury, a day you cannot train, a lift you want to push"
          aria-describedby={notesHelpId}
          aria-invalid={problems.notes ? 'true' : undefined}
          className={FIELD}
        />
        <p id={notesHelpId} className={`mt-1 text-sm ${problems.notes ? 'text-warn' : 'text-ash'}`}>
          {brief.notes.length} / {limit}
          {problems.notes ? `. ${problems.notes}` : ''}
        </p>
      </div>

      <CoachInputs items={coachInputs} onOpenProfile={onOpenProfile} />
    </div>
  );
}

/** The one action of the setup screen, kept in view whatever the length of the form. */
export function SetupFooter({ builder }) {
  const { state, problems, actions } = builder;
  const whyDisabledId = useId();
  const reading = [
    state.insights.status === 'loading' && 'Reading your recent training...',
    state.review.status === 'loading' && builder.reviewReading,
  ].find(Boolean);
  const blocked = Object.keys(problems).length > 0 || Boolean(reading);
  const whyBlocked = reading || problems.goal || problems.notes || '';
  return (
    <div>
      <button
        type="button"
        data-testid="builder-write"
        onClick={actions.start}
        disabled={blocked}
        aria-describedby={blocked ? whyDisabledId : undefined}
        className={PRIMARY_BUTTON}
      >
        Write my program
      </button>
      {blocked && whyBlocked && <p id={whyDisabledId} className="mt-2 text-center text-sm text-ash">{whyBlocked}</p>}
    </div>
  );
}
