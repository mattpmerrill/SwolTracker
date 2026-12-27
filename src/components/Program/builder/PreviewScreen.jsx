import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { describePreviewWeeks, describeScrollEdges, describeWeekForPreview, scrollLeftByPage, scrollLeftToReveal, STRIP_FADE_PX } from '../../../lib/programBuilderFlow';
import { isRedoing } from '../../../lib/programBuilderState';
import ExerciseFigure from '../../Exercise/ExerciseFigure';
import { findMotion } from '../../../lib/exerciseMotion';
import { FOCUS_RING, PRIMARY_BUTTON, QUIET_BUTTON, SCREEN_HEADING, SECONDARY_BUTTON } from './styles';

// Where a tab sits in the strip's scrolled content, which is what the pure scroll functions take.
const measureTab = (strip, tab) => ({
  left: tab.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft,
  width: tab.offsetWidth,
});
const measureTabs = (strip, tabs) => tabs.filter(Boolean).map((tab) => measureTab(strip, tab));

// The strip is solid up to STRIP_FADE_PX (44px) from a hidden edge, fades out over the next 16px and is
// invisible in the last 28px, where the arrow sits: no tab text ever runs into the arrow. Whole class
// strings, so Tailwind finds them. Keyed by "<fade the start>-<fade the end>".
const FADE = {
  'false-false': '',
  'false-true': '[mask-image:linear-gradient(to_right,black_calc(100%_-_44px),transparent_calc(100%_-_28px))]',
  'true-false': '[mask-image:linear-gradient(to_left,black_calc(100%_-_44px),transparent_calc(100%_-_28px))]',
  'true-true': '[mask-image:linear-gradient(to_right,transparent_28px,black_44px,black_calc(100%_-_44px),transparent_calc(100%_-_28px))]',
};

const NO_EDGES = { start: false, end: false, hiddenStart: 0, hiddenEnd: 0 };

// The cue at an edge that hides weeks: the strip fades out there (FADE) and an arrow with the number of
// weeks out of view sits in the empty space. A tap scrolls there. It exists only on the side that hides
// something. Not a tab stop: the tabs themselves move with the arrow keys. z-10: a masked element is
// painted as a layer of its own, and the strip would otherwise sit on top of the arrow and take its taps.
function StripArrow({ side, count, onClick }) {
  const start = side === 'start';
  const Icon = start ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      data-testid={`builder-weeks-${side}`}
      onClick={onClick}
      className={`absolute inset-y-0 z-10 w-7 flex flex-col items-center justify-center text-chalk ${start ? 'left-0' : 'right-0'}`}
    >
      <Icon className="w-5 h-5" />
      {count > 0 && <span className="text-xs font-semibold tabular-nums">+{count}</span>}
    </button>
  );
}

function VarietyLine({ program, busy, onMoreVariety }) {
  const { level, headline, detail } = program.varietyText;
  const low = level === 'low';
  return (
    <div className="border-y border-line py-3">
      <p className={`flex items-start gap-2 text-base font-semibold text-balance ${low ? 'text-warn' : 'text-chalk'}`}>
        {low && <AlertTriangle aria-hidden="true" className="mt-1 w-4 h-4 shrink-0" />}
        <span>{headline}</span>
      </p>
      {detail && <p className="mt-1 text-sm text-ash">{detail}</p>}
      {low && (
        <button type="button" data-testid="builder-more-variety" onClick={onMoreVariety} disabled={busy} className={`mt-3 ${SECONDARY_BUTTON}`}>
          More variety
        </button>
      )}
    </div>
  );
}

function Day({ day, body }) {
  // A column for figures only when this day has at least one, so names line up and no day shows empty tiles.
  const hasFigures = day.exercises.some((exercise) => findMotion(exercise.name));
  return (
    <li>
      <h3 className="pt-4 pb-2 border-b border-line text-lg leading-snug">
        <span className="font-semibold text-chalk">{day.day.slice(0, 3)}</span>
        <span className="ml-2 text-ash">{day.focus}</span>
      </h3>
      <ul>
        {day.exercises.map((exercise, index) => (
          // Names repeat in a day (two sets of the same lift as separate rows), so the position is part of the key.
          <li key={`${exercise.name}-${index}`} className="flex gap-3 py-3 border-b border-line min-w-0">
            {hasFigures && (
              <span aria-hidden="true" className="w-12 h-12 shrink-0 rounded-thumb bg-raise overflow-hidden">
                <ExerciseFigure name={exercise.name} body={body} className="w-full h-full" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3 min-w-0">
                <span className="min-w-0 text-base font-semibold text-chalk break-words">{exercise.name}</span>
                <span className="shrink-0 whitespace-nowrap text-right text-base text-chalk type-figure">
                  {exercise.setsReps}
                  {exercise.load && <span className="block text-sm text-ash">{exercise.load}</span>}
                </span>
              </div>
              {/* The coaching cue wraps under the name, full width, instead of being cut off in the narrow right column. */}
              {exercise.note && <p className="mt-1 text-sm leading-snug text-ash break-words max-w-[60ch]">{exercise.note}</p>}
            </div>
          </li>
        ))}
      </ul>
    </li>
  );
}

function WeekPanel({ program, index, view, busy, error, onRedo, panelId, tabId, body }) {
  const week = describeWeekForPreview(program.weeks[index], program.filledRestDays[index] ?? []);
  return (
    <div id={panelId} role="tabpanel" aria-labelledby={tabId} aria-busy={busy || undefined} className="mt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xl font-semibold text-chalk">{view.title}</p>
          <p className="text-sm text-ash">{view.dateRange}</p>
          {view.copied && <p className="mt-1 text-sm font-semibold text-warn">Same as the week before</p>}
        </div>
        <button type="button" data-testid={`builder-redo-${index}`} onClick={onRedo} disabled={busy} className={`${SECONDARY_BUTTON} shrink-0`}>
          {busy
            ? <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
            : <RefreshCw aria-hidden="true" className="w-4 h-4" />}
          {busy ? 'Writing...' : 'Redo this week'}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-warn">{error}</p>}
      {busy && <p role="status" className="mt-2 text-sm text-chalk">Writing this week again. The days below are the old version.</p>}
      <div className={busy ? 'opacity-40' : undefined}>
        <ul>
          {week.days.map((day) => <Day key={day.day} day={day} body={body} />)}
        </ul>
        {week.restLine && <p className="mt-3 text-sm text-ash">{week.restLine}</p>}
        {week.filledLine && <p className="mt-1 text-sm text-ash">{week.filledLine}</p>}
      </div>
    </div>
  );
}

/**
 * The program as written, to read before saving: its name and goal, how new it is, and every week
 * on its own tab. A redo marks only its own week busy; the other weeks stay usable.
 */
export default function PreviewScreen({ builder, headingRef, body }) {
  const { state, actions } = builder;
  const { program } = state;
  const [selected, setSelected] = useState(0);
  const [edges, setEdges] = useState(NO_EDGES);
  const tabsId = useId();
  const tabRefs = useRef([]);
  const stripRef = useRef(null);
  const views = describePreviewWeeks({
    startWeek: state.runBrief.startWeek,
    weekCount: program.weeks.length,
    programStartDate: builder.programStartDate,
    copiedWeeks: program.copiedWeeks,
  });

  // The strip scrolls sideways: fade and label the edges that hide a week, and keep the selected week
  // in view (an arrow key or a redo can select one that is off to the side).
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return undefined;
    const measure = () => {
      const next = describeScrollEdges({ scrollLeft: strip.scrollLeft, clientWidth: strip.clientWidth, scrollWidth: strip.scrollWidth, items: measureTabs(strip, tabRefs.current), inset: STRIP_FADE_PX });
      setEdges((previous) => (Object.keys(next).every((key) => previous[key] === next[key]) ? previous : next));
    };
    measure();
    strip.addEventListener('scroll', measure, { passive: true });
    // The tabs too: when the font arrives their width changes, and the strip itself does not resize.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(strip);
    tabRefs.current.forEach((tab) => tab && observer?.observe(tab));
    return () => {
      strip.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, []);
  useEffect(() => {
    const strip = stripRef.current;
    const tab = tabRefs.current[selected];
    if (!strip || !tab) return;
    const { left: itemLeft } = measureTab(strip, tab);
    // Set directly instead of scrollIntoView: that would also scroll the dialog's body.
    strip.scrollLeft = scrollLeftToReveal({ scrollLeft: strip.scrollLeft, clientWidth: strip.clientWidth, itemLeft, itemWidth: tab.offsetWidth });
  }, [selected]);
  const scrollStrip = (direction) => {
    const strip = stripRef.current;
    if (!strip) return;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip.scrollTo({ left: scrollLeftByPage({ scrollLeft: strip.scrollLeft, clientWidth: strip.clientWidth, scrollWidth: strip.scrollWidth, direction }), behavior: reduced ? 'auto' : 'smooth' });
  };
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
        {program.goal && <p className="mt-2 text-base text-ash">{program.goal}</p>}
      </div>

      <VarietyLine program={program} busy={isRedoing(state)} onMoreVariety={actions.moreVariety} />

      <div>
        {/* The fade and the arrow at an edge say there are more weeks to scroll to on that side. */}
        <div className="relative">
          {edges.start && <StripArrow side="start" count={edges.hiddenStart} onClick={() => scrollStrip('start')} />}
          {edges.end && <StripArrow side="end" count={edges.hiddenEnd} onClick={() => scrollStrip('end')} />}
          <div ref={stripRef} role="tablist" aria-label="Weeks" className={`flex gap-2 overflow-x-auto p-1 ${FADE[`${edges.start}-${edges.end}`]}`} onKeyDown={onTabKeyDown}>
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
                  className={`shrink-0 min-h-12 rounded-control border px-3 py-1 text-left text-sm font-semibold ${active ? 'border-chalk bg-chalk text-ground' : 'border-line text-chalk hover:bg-raise'} ${FOCUS_RING}`}
                >
                  <span className="block whitespace-nowrap">{view.title}</span>
                  <span className={`block whitespace-nowrap font-normal ${active ? '' : 'text-ash'}`}>{view.dateRange}</span>
                  {view.copied && <span className={`block whitespace-nowrap font-normal ${active ? '' : 'text-warn'}`}>Same as the week before</span>}
                </button>
              );
            })}
          </div>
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
          body={body}
        />
      </div>

      <button type="button" onClick={actions.changeRequest} className={`${QUIET_BUTTON} -ml-5`}>Change the request</button>
    </div>
  );
}

/**
 * What saving will do and the button that does it, outside the scrolling part so a long program never
 * pushes it out of reach. A refused save keeps the program on screen and says why, right above the button.
 */
export function PreviewFooter({ builder }) {
  const { state, target, actions } = builder;
  const redoing = isRedoing(state);
  return (
    <div className="space-y-2">
      {state.saveError && (
        <p role="alert" data-testid="builder-save-error" className="text-sm text-warn">
          {state.saveError.message}
        </p>
      )}
      <p className="text-sm text-ash" data-testid="builder-target">
        {target?.dateRange && <span className="font-semibold text-chalk">Covers {target.dateRange}. </span>}
        {redoing ? 'Saving waits for the week being written.' : target?.summary}
      </p>
      <button type="button" data-testid="builder-save" onClick={actions.requestSave} disabled={redoing} className={PRIMARY_BUTTON}>Save program</button>
    </div>
  );
}
