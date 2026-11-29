import { lazy, Suspense, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { DaySelector } from '../Workout';

// Opened from a link inside the strip, so it ships as its own chunk and costs nothing until used.
const ProgramOverviewSheet = lazy(() => import('./ProgramOverviewSheet'));

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';

/** Fill of one week segment. Shape, not just color, tells the states apart. */
function Segment({ segment }) {
  const { state, fraction, isCurrent, isViewed } = segment;
  const marked = isCurrent
    ? 'ring-1 ring-orange-400 ring-offset-1 ring-offset-zinc-900'
    : isViewed ? 'ring-1 ring-zinc-400 ring-offset-1 ring-offset-zinc-900' : '';
  // A missed week is a thin line, a planned one a bar that fills with the sessions done.
  if (state === 'missed') {
    return <span className={`relative flex-1 h-1.5 flex items-center rounded-full ${marked}`}><span className="h-0.5 w-full rounded-full bg-amber-400" /></span>;
  }
  const filled = state === 'done' ? 'bg-green-400' : 'bg-gradient-to-r from-orange-500 to-red-500';
  const track = state === 'unplanned' ? 'bg-zinc-800/40' : 'bg-zinc-800';
  return (
    <span className={`relative flex-1 h-1.5 rounded-full overflow-hidden ${track} ${marked}`}>
      {state !== 'unplanned' && fraction > 0 && (
        <span className={`absolute inset-y-0 left-0 rounded-full ${filled}`} style={{ width: `${Math.round(fraction * 100)}%` }} />
      )}
    </span>
  );
}

/**
 * The program at the top of the workout screen: where the lifter is ("Week 2 of 4"), one segment per
 * week of the program, and, when opened, the week and day controls. Every label and count comes
 * from buildProgramStrip; this only lays them out.
 */
export default function ProgramStrip({
  strip,
  currentWeek,
  currentDay,
  actualCurrentWeek,
  weekDates,
  isViewingToday,
  minAvailableWeek,
  maxAvailableWeek,
  onPreviousWeek,
  onNextWeek,
  onDayChange,
  onGoToCurrentWeek,
  isWorkoutComplete,
  isWorkoutPartial,
  isWorkoutMissed,
  workoutProgram,
  userId,
  overview,
}) {
  const [expanded, setExpanded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const panelId = useId();
  const overviewButtonRef = useRef(null);

  const detail = [strip.detail, strip.viewingLabel].filter(Boolean).join(' \u00b7 ');
  const eyebrowTone = strip.kind === 'in_program' ? 'text-orange-400' : 'text-zinc-500';

  const selectWeek = (week) => {
    overview.onSelectWeek(week);
    closeSheet();
  };

  const closeSheet = () => {
    setSheetOpen(false);
    // The sheet unmounts, so hand focus back to the button that opened it.
    overviewButtonRef.current?.focus();
  };

  return (
    <section data-testid="program-strip" aria-label="Program" className="mb-4 rounded-2xl bg-zinc-900/70 border border-zinc-800">
      <div className="relative">
        <button
          type="button"
          data-testid="program-strip-toggle"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          aria-controls={panelId}
          className={`w-full flex items-center gap-3 pl-4 py-2 text-left rounded-2xl hover:bg-zinc-800/40 transition-colors ${isViewingToday ? 'pr-4' : 'pr-28'} ${FOCUS_RING}`}
        >
          <span className="min-w-0 flex-1 block">
            {strip.eyebrow && (
              <span className={`block text-[11px] font-semibold uppercase tracking-wider truncate ${eyebrowTone}`}>
                {strip.eyebrow}
              </span>
            )}
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-base font-bold text-white leading-snug">{strip.title}</span>
              {detail && <span className="text-xs text-zinc-400">{detail}</span>}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`w-5 h-5 shrink-0 text-zinc-500 motion-safe:transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
        {!isViewingToday && (
          <button
            type="button"
            data-testid="program-today"
            onClick={() => {
              onGoToCurrentWeek();
              setExpanded(false);
            }}
            className={`absolute right-11 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-full bg-gradient-to-r from-orange-500 to-red-500 text-white text-sm font-semibold ${FOCUS_RING}`}
          >
            Today
          </button>
        )}
      </div>

      {strip.segments.length > 0 && (
        <div role="img" aria-label={strip.segmentsLabel} className="flex gap-1 px-4 pb-2.5">
          {strip.segments.map((segment) => <Segment key={segment.week} segment={segment} />)}
        </div>
      )}

      {expanded && (
        <div id={panelId} className="px-4 pb-3 pt-3 border-t border-zinc-800">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              data-testid="program-week-prev"
              onClick={onPreviousWeek}
              disabled={currentWeek <= minAvailableWeek}
              aria-label="Previous week"
              className={`w-10 h-10 rounded-xl bg-zinc-800/80 flex items-center justify-center hover:bg-zinc-700 transition-colors disabled:opacity-30 ${FOCUS_RING}`}
            >
              <ChevronLeft aria-hidden="true" className="w-5 h-5" />
            </button>
            <p className="text-sm text-zinc-300 text-center" aria-live="polite">
              {strip.dateRange}
              <span className="block text-xs text-zinc-500">{strip.weekSummaryLabel}</span>
            </p>
            <button
              type="button"
              data-testid="program-week-next"
              onClick={onNextWeek}
              disabled={currentWeek >= maxAvailableWeek}
              aria-label="Next week"
              className={`w-10 h-10 rounded-xl bg-zinc-800/80 flex items-center justify-center hover:bg-zinc-700 transition-colors disabled:opacity-30 ${FOCUS_RING}`}
            >
              <ChevronRight aria-hidden="true" className="w-5 h-5" />
            </button>
          </div>
          <DaySelector
            currentDay={currentDay}
            currentWeek={currentWeek}
            actualCurrentWeek={actualCurrentWeek}
            weekDates={weekDates}
            onDayChange={onDayChange}
            isWorkoutComplete={isWorkoutComplete}
            isWorkoutPartial={isWorkoutPartial}
            isWorkoutMissed={isWorkoutMissed}
            workoutProgram={workoutProgram}
            userId={userId}
          />
          <button
            ref={overviewButtonRef}
            type="button"
            data-testid="program-overview-open"
            onClick={() => setSheetOpen(true)}
            aria-haspopup="dialog"
            className={`mt-1 py-2 text-sm font-medium text-orange-400 hover:text-orange-300 rounded-lg ${FOCUS_RING}`}
          >
            See the whole program
          </button>
        </div>
      )}

      {sheetOpen && (
        <Suspense
          fallback={(
            <div className="fixed inset-0 z-50 bg-zinc-950/60 flex items-center justify-center" role="status" aria-label="Loading program">
              <Loader2 className="w-8 h-8 motion-safe:animate-spin text-orange-500" />
            </div>
          )}
        >
          <ProgramOverviewSheet {...overview} onSelectWeek={selectWeek} onClose={closeSheet} />
        </Suspense>
      )}
    </section>
  );
}
