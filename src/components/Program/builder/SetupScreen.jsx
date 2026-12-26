import { useId } from 'react';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { describeFollows, describeProgramDates, isShortRequest, notesLimit, setupTitle } from '../../../lib/programBuilderFlow';
import { FIELD, FOCUS_RING, ICON_BUTTON, PRIMARY_BUTTON, QUIET_BUTTON, SCREEN_HEADING } from './styles';

const DIRECTIONS = [
  { value: 'build_on', label: 'Build on it', hint: 'Same goal, heavier, fresh accessory work' },
  { value: 'change_focus', label: 'Change focus', hint: 'A new goal' },
  { value: 'deload_first', label: 'Deload first', hint: 'An easy first week, then build' },
];

function Direction({ brief, onChange }) {
  const name = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold text-zinc-300 mb-2">What comes next</legend>
      {DIRECTIONS.map((option) => {
        const checked = brief.direction === option.value;
        return (
          <label
            key={option.value}
            className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-orange-400 ${checked ? 'border-orange-500 bg-orange-500/10' : 'border-zinc-700 bg-zinc-950/60 hover:bg-zinc-800/50'}`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={checked}
              onChange={() => onChange({ direction: option.value })}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className={`mt-1 h-4 w-4 shrink-0 rounded-full border-2 ${checked ? 'border-orange-400 bg-orange-400 shadow-[inset_0_0_0_3px_#18181b]' : 'border-zinc-500'}`}
            />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-white">{option.label}</span>
              <span className="block text-sm text-zinc-300">{option.hint}</span>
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
    <fieldset className="space-y-2" data-testid="builder-start-choice">
      <legend className="text-sm font-semibold text-zinc-300 mb-2">Start</legend>
      {choice.options.map((option) => {
        const checked = brief.startWeek === option.startWeek;
        return (
          <label
            key={option.key}
            className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-orange-400 ${checked ? 'border-orange-500 bg-orange-500/10' : 'border-zinc-700 bg-zinc-950/60 hover:bg-zinc-800/50'}`}
          >
            <input
              type="radio"
              name={name}
              value={option.key}
              checked={checked}
              onChange={() => onChange({ startWeek: option.startWeek })}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className={`h-4 w-4 shrink-0 rounded-full border-2 ${checked ? 'border-orange-400 bg-orange-400 shadow-[inset_0_0_0_3px_#18181b]' : 'border-zinc-500'}`}
            />
            <span className="min-w-0 text-base font-semibold text-white">{option.label}</span>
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
      <p id="builder-length-label" className="text-sm font-semibold text-zinc-300 mb-2">Length</p>
      <div className="flex items-center gap-3" role="group" aria-labelledby="builder-length-label">
        <button type="button" className={ICON_BUTTON} onClick={() => step(-1)} disabled={brief.weekCount <= 1} aria-label="One week fewer">
          <Minus aria-hidden="true" className="w-5 h-5" />
        </button>
        <output data-testid="builder-length" aria-live="polite" className="min-w-24 text-center text-lg font-bold text-white">
          {brief.weekCount} {brief.weekCount === 1 ? 'week' : 'weeks'}
        </output>
        <button type="button" className={ICON_BUTTON} onClick={() => step(1)} disabled={brief.weekCount >= 12} aria-label="One week more">
          <Plus aria-hidden="true" className="w-5 h-5" />
        </button>
      </div>
      {dates && <p className="mt-2 text-sm text-zinc-300">{dates}</p>}
    </div>
  );
}

function CoachInputs({ items, onOpenProfile }) {
  return (
    <details className="group rounded-2xl border border-zinc-800 bg-zinc-950/60">
      <summary className={`flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-semibold text-zinc-200 ${FOCUS_RING}`}>
        What the coach will use
        <ChevronDown aria-hidden="true" className="w-4 h-4 text-zinc-400 transition-transform group-open:rotate-180" />
      </summary>
      <dl className="space-y-2 px-4 pb-4">
        {items.map((item) => (
          <div key={item.key} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
            <dt className="text-zinc-400">{item.label}</dt>
            <dd className={`text-right ${item.missing ? 'text-amber-300' : 'text-zinc-100'}`}>
              {item.value}
              {item.missing && (
                // On its own line and a full touch target: a link-sized button is too small to hit on a phone.
                <button type="button" onClick={onOpenProfile} className={`${QUIET_BUTTON} block ml-auto`}>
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
          <p className="mt-1 text-sm text-zinc-300">
            After <span className="font-semibold text-white">{follows.name}</span>
            {follows.goal ? `, goal: ${follows.goal}` : ''}
          </p>
        )}
        {builder.firstProgram && !follows && (
          <p className="mt-1 text-sm text-zinc-300">
            Written from your profile, your equipment and any notes below. You read it before it is saved.
          </p>
        )}
        {retained && (
          <button type="button" onClick={actions.backToPreview} className={`mt-2 ${QUIET_BUTTON} -ml-3`}>
            Back to the program I wrote
          </button>
        )}
      </div>

      {showChoices && <Direction brief={brief} onChange={actions.editBrief} />}

      {showChoices && brief.direction === 'change_focus' && (
        <div>
          <label htmlFor={goalId} className="block text-sm font-semibold text-zinc-300 mb-2">What is the new program for?</label>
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
          {problems.goal && <p id={goalErrorId} className="mt-1 text-sm text-amber-300">{problems.goal}</p>}
        </div>
      )}

      {startChoice && <StartChoice choice={startChoice} brief={brief} onChange={actions.editBrief} />}

      <Length brief={brief} programStartDate={programStartDate} onChange={actions.editBrief} />

      <div>
        <label htmlFor={notesId} className="block text-sm font-semibold text-zinc-300 mb-2">Notes for the coach (optional)</label>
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
        <p id={notesHelpId} className={`mt-1 text-xs ${problems.notes ? 'text-amber-300' : 'text-zinc-400'}`}>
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
      {blocked && whyBlocked && <p id={whyDisabledId} className="mt-2 text-center text-sm text-zinc-300">{whyBlocked}</p>}
    </div>
  );
}
