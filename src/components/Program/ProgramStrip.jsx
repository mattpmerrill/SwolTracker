import { Suspense, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { DaySelector } from '../Workout';
import IconButton from '../ui/IconButton';
import { FOCUS_RING } from '../ui/styles';
import { programRow } from '../../utils/sessionView';
import { lazyWithBoundary } from '../lazyWithBoundary';

// Opened from a link inside the strip, so it ships as its own chunk and costs nothing until used.
const ProgramOverviewSheet = lazyWithBoundary(() => import('./ProgramOverviewSheet'), 'Whole program');

function Chevron({ expanded }) {
  return <ChevronDown aria-hidden="true" className={`w-5 h-5 shrink-0 text-ash motion-safe:transition-transform ${expanded ? 'rotate-180' : ''}`} />;
}

/**
 * One week of the program. Shape, not just colour, tells the states apart:
 *   done      solid chalk bar        partial   chalk bar filled to the share done, amber outline
 *   missed    thin amber line        current   ember bar filled to the share done
 *   upcoming  empty track            unplanned dashed outline, no track
 */
function Segment({ segment }) {
  const { state, fraction, isCurrent, isViewed } = segment;
  const marked = isCurrent
    ? 'ring-1 ring-ember ring-offset-2 ring-offset-ground'
    : isViewed ? 'ring-1 ring-chalk ring-offset-2 ring-offset-ground' : '';
  if (state === 'missed') {
    return <span className={`relative flex-1 h-1.5 flex items-center ${marked}`}><span className="h-0.5 w-full bg-warn" /></span>;
  }
  if (state === 'unplanned') {
    return <span className={`relative flex-1 h-1.5 border border-dashed border-edge ${marked}`} />;
  }
  const fill = { done: 'bg-chalk', partial: 'bg-chalk', current: 'bg-ember' }[state];
  return (
    <span className={`relative flex-1 h-1.5 rounded-sm bg-raise-2 ${state === 'partial' ? 'outline outline-1 outline-warn' : ''} ${marked}`}>
      {/* min-w-2.5: 1 of 4 sessions on a 12-week program is 6px of a 26px segment, which reads as a
          dot, not as progress. Any done session gets a bar at least this wide. */}
      {fill && fraction > 0 && (
        <span className={`absolute inset-y-0 left-0 min-w-2.5 rounded-sm ${fill}`} style={{ width: `${Math.round(fraction * 100)}%` }} />
      )}
    </span>
  );
}

/**
 * The program at the top of the workout screen: where the lifter is ("Week 2 of 4"), the seven days
 * under it, and, when opened, the week arrows and the per-week segments. Every label and count
 * comes from buildProgramStrip; this only lays them out.
 */
export default function ProgramStrip({
  strip,
  currentWeek,
  currentDay,
  actualCurrentWeek,
  weekDates,
  isViewingToday,
  todayDayName,
  todayDate,
  programStartDate,
  minAvailableWeek,
  maxAvailableWeek,
  onPreviousWeek,
  onNextWeek,
  onDayChange,
  onGoToCurrentWeek,
  isWorkoutComplete,
  isWorkoutPartial,
  isWorkoutMissed,
  getCompletionPercentage,
  workoutProgram,
  userId,
  overview,
}) {
  const [expanded, setExpanded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const panelId = useId();
  const overviewButtonRef = useRef(null);

  const row = programRow(strip);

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
    <section data-testid="program-strip" aria-label="Program" className="mb-4">
      <div className="flex items-center gap-3 mb-1">
        <button
          type="button"
          data-testid="program-strip-toggle"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          aria-controls={panelId}
          className={`min-h-11 min-w-0 flex-1 flex items-center gap-1.5 text-left rounded-control ${FOCUS_RING}`}
        >
          <span className="min-w-0" aria-live="polite">
            {/* One line that never wraps: a long date range truncates instead of orphaning a word. */}
            <span className="flex items-baseline gap-2.5 min-w-0 text-sm">
              <span className="shrink-0 font-semibold text-chalk">{row.title}</span>
              {row.detail && <span className="min-w-0 truncate text-ash">{row.detail}</span>}
            </span>
            {(row.note || strip.planHint) && (
              <span className="flex items-baseline gap-2.5 min-w-0 text-sm text-ash">
                {row.note && <span className="min-w-0 truncate">{row.note}</span>}
                {/* An owner on no program: the same row says a program can be planned (it is in the
                    sheet this strip opens). */}
                {strip.planHint && <span data-testid="program-plan-hint" className="shrink-0 text-chalk underline underline-offset-4">{strip.planHint}</span>}
              </span>
            )}
          </span>
          <Chevron expanded={expanded} />
        </button>
        {!isViewingToday && (
          <button
            type="button"
            data-testid="program-today"
            onClick={() => {
              onGoToCurrentWeek();
              setExpanded(false);
            }}
            className={`shrink-0 min-h-11 min-w-11 text-sm text-ash hover:text-chalk underline underline-offset-4 rounded-control ${FOCUS_RING}`}
          >
            Today
          </button>
        )}
      </div>

      <DaySelector
        currentDay={currentDay}
        currentWeek={currentWeek}
        actualCurrentWeek={actualCurrentWeek}
        todayDayName={todayDayName}
        todayDate={todayDate}
        programStartDate={programStartDate}
        weekDates={weekDates}
        onDayChange={onDayChange}
        isWorkoutComplete={isWorkoutComplete}
        isWorkoutPartial={isWorkoutPartial}
        isWorkoutMissed={isWorkoutMissed}
        getCompletionPercentage={getCompletionPercentage}
        workoutProgram={workoutProgram}
        userId={userId}
      />

      {/* The dates are already in the row above, so the panel holds only what that row does not. */}
      {expanded && (
        <div id={panelId} className="mt-2 border-y border-line">
          <div className="flex items-center gap-2">
            <IconButton label="Previous week" data-testid="program-week-prev" onClick={onPreviousWeek} disabled={currentWeek <= minAvailableWeek} className="-ml-2.5">
              <ChevronLeft aria-hidden="true" className="w-5 h-5" />
            </IconButton>
            <div className="min-w-0 flex-1">
              {strip.segments.length > 0 && (
                <>
                  <p className="mb-2 text-sm leading-tight text-ash truncate">{strip.programName}</p>
                  <div role="img" aria-label={strip.segmentsLabel} className="flex gap-1.5">
                    {strip.segments.map((segment) => <Segment key={segment.week} segment={segment} />)}
                  </div>
                </>
              )}
            </div>
            <IconButton label="Next week" data-testid="program-week-next" onClick={onNextWeek} disabled={currentWeek >= maxAvailableWeek} className="-mr-2.5">
              <ChevronRight aria-hidden="true" className="w-5 h-5" />
            </IconButton>
          </div>
          <div className="flex items-center justify-between gap-3 pb-1">
            <p className="min-w-0 truncate text-sm text-ash">{strip.weekSummaryLabel}</p>
            <button
              ref={overviewButtonRef}
              type="button"
              data-testid="program-overview-open"
              onClick={() => setSheetOpen(true)}
              aria-haspopup="dialog"
              className={`shrink-0 min-h-11 text-sm font-semibold text-chalk underline underline-offset-4 rounded-control ${FOCUS_RING}`}
            >
              See the whole program
            </button>
          </div>
        </div>
      )}

      {sheetOpen && (
        <Suspense
          fallback={(
            <div className="fixed inset-0 z-50 bg-ground/80 flex items-center justify-center" role="status" aria-label="Loading program">
              <Loader2 className="w-8 h-8 motion-safe:animate-spin text-chalk" />
            </div>
          )}
        >
          <ProgramOverviewSheet {...overview} onSelectWeek={selectWeek} onReviewProgram={reviewProgram} onPlanProgram={planProgram} onClose={closeSheet} />
        </Suspense>
      )}
    </section>
  );
}
