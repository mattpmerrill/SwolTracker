import { lazy, Suspense, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { DaySelector } from '../Workout';

// Opened from a link inside the strip, so it ships as its own chunk and costs nothing until used.
const ProgramOverviewSheet = lazy(() => import('./ProgramOverviewSheet'));

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';

/**
 * One week of the program. Shape, not just color, tells the six states apart:
 *   done      solid green bar        partial   amber bar filled to the share done
 *   missed    thin amber line        current   orange bar filled to the share done
 *   upcoming  empty light track      unplanned dashed outline, no track
 * The track is zinc-700: zinc-800 vanished against the zinc-900 card. The unplanned outline is
 * zinc-500 for the same reason: zinc-600 was nearly invisible on that card.
 */
function Segment({ segment }) {
  const { state, fraction, isCurrent, isViewed } = segment;
  const marked = isCurrent
    ? 'ring-1 ring-orange-400 ring-offset-1 ring-offset-zinc-900'
    : isViewed ? 'ring-1 ring-zinc-300 ring-offset-1 ring-offset-zinc-900' : '';
  if (state === 'missed') {
    return <span className={`relative flex-1 h-1.5 flex items-center rounded-full ${marked}`}><span className="h-0.5 w-full rounded-full bg-amber-400" /></span>;
  }
  if (state === 'unplanned') {
    return <span className={`relative flex-1 h-1.5 rounded-full border border-dashed border-zinc-500 ${marked}`} />;
  }
  const fill = {
    done: 'bg-green-400',
    partial: 'bg-amber-400',
    current: 'bg-gradient-to-r from-orange-500 to-red-500',
  }[state];
  return (
    <span className={`relative flex-1 h-1.5 rounded-full overflow-hidden bg-zinc-700 ${marked}`}>
      {/* min-w-2.5: 1 of 4 sessions on a 12-week program is 6px of a 26px segment, which reads as a
          dot, not as progress. Any done session gets a bar at least this wide. */}
      {fill && fraction > 0 && (
        <span className={`absolute inset-y-0 left-0 min-w-2.5 rounded-full ${fill}`} style={{ width: `${Math.round(fraction * 100)}%` }} />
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

  const eyebrowTone = strip.kind === 'in_program' ? 'text-orange-400' : 'text-zinc-500';

  const selectWeek = (week) => {
    overview.onSelectWeek(week);
    closeSheet();
  };

  // The overview closes first and focus lands back on its button, which is also where the review
  // returns focus to when it closes.
  const reviewProgram = (cycle) => {
    closeSheet();
    overview.onReviewProgram(cycle, overviewButtonRef.current);
  };

  // Same hand-off as the review: the overview closes, the builder takes focus and gives it back to
  // the button that opened the overview when it closes.
  const planProgram = () => {
    closeSheet();
    overview.onPlanProgram?.(overviewButtonRef.current);
  };

  const closeSheet = () => {
    setSheetOpen(false);
    // The sheet unmounts, so hand focus back to the button that opened it.
    overviewButtonRef.current?.focus();
  };

  return (
    <section data-testid="program-strip" aria-label="Program" className="mb-4 rounded-2xl bg-zinc-900/70 border border-zinc-800">
      <div className="relative">
        {/* The chevron is the last thing in the row in every state (its -mr-1 cancels the empty edge of
            the icon's box, so the drawn arrow lines up with the segments). The Today pill is laid over
            the row, to the chevron's left, so the text reserves room for it instead of the chevron
            moving. A strip without segments still keeps a 64px floor so states do not jump in height. */}
        <button
          type="button"
          data-testid="program-strip-toggle"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          aria-controls={panelId}
          className={`w-full flex items-center gap-3 pl-4 pr-4 py-2 text-left rounded-2xl hover:bg-zinc-800/40 transition-colors ${strip.segments.length > 0 ? '' : 'min-h-16'} ${FOCUS_RING}`}
        >
          <span className={`min-w-0 flex-1 block ${isViewingToday ? '' : 'pr-[4.75rem]'}`}>
            {strip.topLine && (
              <span className={`block text-[11px] font-semibold uppercase tracking-wide truncate ${eyebrowTone}`}>
                {strip.topLine}
              </span>
            )}
            {/* One line that never wraps: a long date range truncates instead of orphaning a word. */}
            <span className="flex items-baseline gap-2 min-w-0">
              <span className="shrink-0 text-base font-bold text-white leading-snug">{strip.title}</span>
              {strip.detail && <span className="min-w-0 truncate text-xs text-zinc-400">{strip.detail}</span>}
              {/* An owner on no program: the same row says a program can be planned (it is in the sheet
                  this strip opens). It yields first when the row is tight, never the date range. */}
              {strip.planHint && <span data-testid="program-plan-hint" className="min-w-0 truncate text-xs font-medium text-orange-400">{strip.planHint}</span>}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`w-5 h-5 shrink-0 -mr-1 text-zinc-500 motion-safe:transition-transform ${expanded ? 'rotate-180' : ''}`}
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
            // The pill looks 32px tall so it does not outweigh the title, but a thumb needs 44px. The
            // invisible ::before adds 6px above and below (and 4px to the sides). The sides stay
            // inside the 4.75rem the text reserves and short of the chevron, so it covers no text.
            className={`absolute right-10 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-full bg-gradient-to-r from-orange-500 to-red-500 text-white text-sm font-semibold before:absolute before:-inset-x-1 before:-inset-y-1.5 ${FOCUS_RING}`}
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
          <ProgramOverviewSheet {...overview} onSelectWeek={selectWeek} onReviewProgram={reviewProgram} onPlanProgram={planProgram} onClose={closeSheet} />
        </Suspense>
      )}
    </section>
  );
}
