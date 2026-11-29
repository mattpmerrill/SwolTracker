import { useId, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { describePreviewWeeks, describeWeekForPreview } from '../../../lib/programBuilderFlow';
import { isRedoing } from '../../../lib/programBuilderState';
import { FOCUS_RING, PRIMARY_BUTTON, QUIET_BUTTON, SCREEN_HEADING, SECONDARY_BUTTON } from './styles';

function VarietyLine({ program, busy, onMoreVariety }) {
  const { level, headline, detail } = program.varietyText;
  const low = level === 'low';
  return (
    <div className={`rounded-2xl border px-4 py-3 ${low ? 'border-amber-500/40 bg-amber-500/10' : 'border-zinc-800 bg-zinc-950/60'}`}>
      <p className={`flex items-start gap-2 text-sm font-semibold ${low ? 'text-amber-200' : 'text-white'}`}>
        {low && <AlertTriangle aria-hidden="true" className="mt-0.5 w-4 h-4 shrink-0" />}
        <span>{headline}</span>
      </p>
      {detail && <p className="mt-1 text-sm text-zinc-300">{detail}</p>}
      {low && (
        <button type="button" data-testid="builder-more-variety" onClick={onMoreVariety} disabled={busy} className={`mt-2 ${SECONDARY_BUTTON}`}>
          More variety
        </button>
      )}
    </div>
  );
}

function Day({ day }) {
  return (
    <li className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-3">
      <p className="text-sm font-semibold text-white">
        <span className="text-orange-300">{day.day.slice(0, 3)}</span>
        <span className="mx-1.5 text-zinc-600" aria-hidden="true">&middot;</span>
        {day.focus}
      </p>
      <ul className="mt-2 space-y-1">
        {day.exercises.map((exercise, index) => (
          // Names repeat in a day (two sets of the same lift as separate rows), so the position is part of the key.
          <li key={`${exercise.name}-${index}`} className="flex items-baseline justify-between gap-3 text-sm min-w-0">
            <span className="min-w-0 text-zinc-100">{exercise.name}</span>
            <span className="shrink-0 text-right text-zinc-300">
              {exercise.setsReps}
              {exercise.load && <span className="block text-xs text-zinc-400 max-w-40 sm:max-w-64 truncate">{exercise.load}</span>}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

function WeekPanel({ program, index, view, busy, error, onRedo, panelId, tabId }) {
  const week = describeWeekForPreview(program.weeks[index], program.filledRestDays[index] ?? []);
  return (
    <div id={panelId} role="tabpanel" aria-labelledby={tabId} aria-busy={busy || undefined} className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-semibold text-white">{view.title}</p>
          <p className="text-sm text-zinc-300">{view.dateRange}</p>
          {view.copied && <p className="mt-1 text-sm font-semibold text-amber-300">Same as the week before</p>}
        </div>
        <button type="button" data-testid={`builder-redo-${index}`} onClick={onRedo} disabled={busy} className={`${SECONDARY_BUTTON} shrink-0 flex items-center gap-2`}>
          {busy
            ? <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
            : <RefreshCw aria-hidden="true" className="w-4 h-4" />}
          {busy ? 'Writing...' : 'Redo this week'}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
      <div className={busy ? 'opacity-50' : undefined}>
        <ul className="space-y-2">
          {week.days.map((day) => <Day key={day.day} day={day} />)}
        </ul>
        {week.restLine && <p className="mt-2 text-sm text-zinc-400">{week.restLine}</p>}
        {week.filledLine && <p className="mt-1 text-xs text-zinc-500">{week.filledLine}</p>}
      </div>
    </div>
  );
}

/**
 * The program as written, to read before saving: its name and goal, how new it is, and every week
 * on its own tab. A redo marks only its own week busy; the other weeks stay usable.
 */
export default function PreviewScreen({ builder, headingRef }) {
  const { state, target, actions } = builder;
  const { program } = state;
  const [selected, setSelected] = useState(0);
  const tabsId = useId();
  const tabRefs = useRef([]);
  const views = describePreviewWeeks({
    startWeek: state.runBrief.startWeek,
    weekCount: program.weeks.length,
    programStartDate: builder.programStartDate,
    copiedWeeks: program.copiedWeeks,
  });
  const redoing = isRedoing(state);

  // Arrow keys move between the tabs, as a tablist is expected to.
  const onTabKeyDown = (event) => {
    const last = views.length - 1;
    const next = { ArrowRight: selected === last ? 0 : selected + 1, ArrowLeft: selected === 0 ? last : selected - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setSelected(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>{program.name}</h2>
        {program.goal && <p className="mt-1 text-sm text-zinc-300">{program.goal}</p>}
      </div>

      <VarietyLine program={program} busy={redoing} onMoreVariety={actions.moreVariety} />

      <div>
        <div role="tablist" aria-label="Weeks" className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1" onKeyDown={onTabKeyDown}>
          {views.map((view) => {
            const active = view.index === selected;
            return (
              <button
                key={view.index}
                ref={(node) => { tabRefs.current[view.index] = node; }}
                type="button"
                role="tab"
                id={`${tabsId}-tab-${view.index}`}
                aria-selected={active}
                aria-controls={`${tabsId}-panel-${view.index}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setSelected(view.index)}
                className={`shrink-0 min-h-11 rounded-xl border px-3 text-left text-sm font-semibold ${active ? 'border-orange-500 bg-orange-500/10 text-white' : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'} ${FOCUS_RING}`}
              >
                <span className="block">{view.title}</span>
                {view.copied && <span className="block text-xs font-medium text-amber-300">Same as the week before</span>}
              </button>
            );
          })}
        </div>
        <WeekPanel
          program={program}
          index={selected}
          view={views[selected]}
          busy={state.redo[selected] !== undefined}
          error={state.redoErrors[selected]}
          onRedo={() => actions.redoWeek(selected)}
          panelId={`${tabsId}-panel-${selected}`}
          tabId={`${tabsId}-tab-${selected}`}
        />
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 px-4 py-3">
        <p className="text-sm font-semibold text-white">{target?.dateRange ? `Covers ${target.dateRange}` : 'Ready to save'}</p>
        {target && <p className="text-sm text-zinc-300">{target.summary}</p>}
      </div>

      {state.saveError && (
        <p role="alert" data-testid="builder-save-error" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          {state.saveError.message}
        </p>
      )}

      <div className="space-y-2">
        <button type="button" data-testid="builder-save" onClick={actions.requestSave} disabled={redoing} className={PRIMARY_BUTTON}>Save program</button>
        {redoing && <p className="text-center text-sm text-zinc-300">Saving waits for the week being written.</p>}
        <button type="button" onClick={actions.changeRequest} className={`${QUIET_BUTTON} w-full`}>Change the request</button>
      </div>
    </div>
  );
}
