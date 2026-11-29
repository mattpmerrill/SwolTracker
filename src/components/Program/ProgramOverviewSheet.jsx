import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { buildProgramOverview, describePlanProgramAction } from '../../lib/programOverviewSheet';

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Text, not just color, carries the state of a day.
const DAY_STATE = {
  done: { word: 'Done', className: 'text-green-400' },
  missed: { word: 'Skipped', className: 'text-amber-300' },
  planned: { word: '', className: 'text-zinc-400' },
  rest: { word: '', className: 'text-zinc-500' },
};

function WeekRow({ week, onSelect }) {
  const restDays = week.days.filter((day) => day.state === 'rest');
  return (
    <li
      data-current-week={week.isCurrent || undefined}
      className={`py-3 border-t border-zinc-800/70 first:border-t-0 ${week.isCurrent ? 'bg-orange-500/10 rounded-lg px-2 -mx-2 border-transparent' : ''}`}
    >
      <button
        type="button"
        onClick={() => onSelect(week.week)}
        className={`w-full flex items-center justify-between gap-2 text-left rounded-lg ${FOCUS_RING}`}
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-white">
            {week.label}
            {week.isCurrent && <span className="ml-2 text-[11px] font-medium text-orange-300">This week</span>}
          </span>
          {week.dateRange && week.dateRange !== week.label && (
            <span className="block text-xs text-zinc-400">{week.dateRange}</span>
          )}
        </span>
        <span className="shrink-0 flex items-center gap-1 text-xs text-zinc-400">
          {/* A program whose weeks are not written yet would repeat "Not planned" down the sheet;
              a quiet dash says the same without the wall of text. */}
          {week.hasProgram
            ? `${week.done}/${week.planned} done`
            : <span role="img" aria-label="Not planned yet" className="text-zinc-600">{'\u2014'}</span>}
          <ChevronRight aria-hidden="true" className="w-4 h-4 text-zinc-500" />
        </span>
      </button>
      {week.hasProgram && (
        <ul className="mt-2 space-y-1">
          {week.days.filter((day) => day.state !== 'rest').map((day) => {
            const tone = DAY_STATE[day.state];
            return (
              <li key={day.day} className="flex items-baseline justify-between gap-3 text-xs min-w-0">
                <span className="truncate text-zinc-300">
                  <span className="font-semibold text-zinc-400">{day.day.slice(0, 3)}</span> {day.focus}
                </span>
                {tone.word && <span className={`shrink-0 ${tone.className}`}>{tone.word}</span>}
              </li>
            );
          })}
          {restDays.length > 0 && (
            <li className="text-xs text-zinc-500">Rest: {restDays.map((day) => day.day.slice(0, 3)).join(', ')}</li>
          )}
        </ul>
      )}
    </li>
  );
}

// The whole-program builder's front door. Loud when the lifter is on no program (it is why they came),
// quiet inside one.
function PlanProgramButton({ action, onClick }) {
  const look = action.prominent
    ? 'min-h-12 text-base bg-gradient-to-r from-orange-700 to-red-700 text-white hover:opacity-90 transition-opacity'
    : 'min-h-11 text-sm border border-zinc-700 bg-zinc-800/60 text-orange-300 hover:bg-zinc-800 hover:text-orange-200';
  return (
    <button
      type="button"
      data-testid="program-plan-open"
      onClick={onClick}
      className={`w-full rounded-xl px-4 font-semibold ${look} ${FOCUS_RING}`}
    >
      {action.label}
    </button>
  );
}

function Group({ group, open, onToggle, onSelectWeek, onReviewProgram }) {
  const bodyId = useId();
  const sessions = group.sessionsPlanned > 0 ? `${group.sessionsDone} of ${group.sessionsPlanned} sessions done` : 'No sessions planned';
  return (
    <section className="rounded-2xl bg-zinc-950/60 border border-zinc-800">
      <h3>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className={`w-full flex items-center gap-3 px-4 py-3 text-left rounded-2xl hover:bg-zinc-800/40 ${FOCUS_RING}`}
        >
          <span className="min-w-0 flex-1 block">
            <span className="block text-base font-bold text-white truncate">{group.title}</span>
            <span className="block text-xs text-zinc-400">
              {[group.progressLabel, group.dateRange].filter(Boolean).join(' \u00b7 ')}
            </span>
            {group.cycle?.goal && <span className="block text-xs text-zinc-400">{group.cycle.goal}</span>}
            <span className="block text-xs text-zinc-400">
              {group.hasWorkouts ? sessions : 'No workouts are planned for these weeks yet.'}
            </span>
          </span>
          <ChevronDown aria-hidden="true" className={`w-5 h-5 shrink-0 text-zinc-500 ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {group.canReview && (
        <div className="px-4 pb-3">
          <button
            type="button"
            data-testid="program-review-open"
            onClick={() => onReviewProgram(group.cycle)}
            aria-label={`Review ${group.title}`}
            className={`min-h-11 px-4 rounded-xl border border-zinc-700 bg-zinc-800/60 text-sm font-semibold text-orange-300 hover:bg-zinc-800 hover:text-orange-200 ${FOCUS_RING}`}
          >
            Review
          </button>
        </div>
      )}
      {open && (
        <ul id={bodyId} className="px-4 pb-2">
          {group.weeks.map((week) => <WeekRow key={week.week} week={week} onSelect={onSelectWeek} />)}
        </ul>
      )}
    </section>
  );
}

/**
 * Every week of the program, grouped by program. Built from data already in memory, so opening it
 * costs no request. Behaves as a modal dialog: Escape closes it, focus stays inside and the page
 * behind it does not scroll.
 */
export default function ProgramOverviewSheet({
  workoutProgram,
  cycles,
  cyclesLoaded,
  actualCurrentWeek,
  programStartDate,
  isDayDone,
  isDayMissed,
  isOwner,
  onSelectWeek,
  onReviewProgram,
  onPlanProgram,
  onClose,
}) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [openOverrides, setOpenOverrides] = useState({});

  const groups = useMemo(
    () => buildProgramOverview({ workoutProgram, cycles, actualCurrentWeek, programStartDate, isDayDone, isDayMissed }),
    [workoutProgram, cycles, actualCurrentWeek, programStartDate, isDayDone, isDayMissed],
  );

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  // The current week can sit below the fold of a long program. 'center' puts it mid-sheet: with
  // 'nearest' a current week that is the last row stopped flush against the bottom edge, where
  // it read as cut off. A list too short to scroll simply stays put. Reduced motion gets an
  // instant jump instead of a smooth scroll.
  useEffect(() => {
    const row = dialogRef.current?.querySelector('[data-current-week]');
    if (!row) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    row.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, []);

  const plan = describePlanProgramAction({ isOwner, cycles, cyclesLoaded, actualCurrentWeek });
  const planBlock = plan.action
    ? <PlanProgramButton action={plan.action} onClick={onPlanProgram} />
    : <p className="text-sm text-zinc-400">{plan.note}</p>;

  const emptyNote = cyclesLoaded
    ? 'You are not on a program yet. A program names a block of weeks, like "Week 2 of 4", so you can see where you are in it.'
    : 'Programs could not be loaded right now, so weeks are shown by date.';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        data-testid="program-overview-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex flex-col w-full max-w-lg max-h-[92dvh] bg-zinc-900 rounded-t-3xl sm:rounded-3xl border border-zinc-700/50 shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 shrink-0">
          <h2 id={titleId} className="text-lg font-bold text-white">Your program</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={`p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors ${FOCUS_RING}`}
          >
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>
        {/* The loud action stays under the header instead of in the list: the list scrolls to this week
            when it opens, which would take a button at its top out of sight. */}
        {plan.placement === 'top' && <div className="px-4 py-3 shrink-0 border-b border-zinc-800">{planBlock}</div>}
        {/* The bottom padding adds the home-indicator inset, so the last row can scroll clear of the screen edge. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] space-y-3">
          {!cycles?.length && <p className="text-sm text-zinc-400">{emptyNote}</p>}
          {groups.length === 0 && <p className="text-sm text-zinc-500">No weeks have been planned yet.</p>}
          {groups.map((group) => (
            <Group
              key={group.key}
              group={group}
              open={openOverrides[group.key] ?? group.defaultOpen}
              onToggle={() => setOpenOverrides((prev) => ({ ...prev, [group.key]: !(prev[group.key] ?? group.defaultOpen) }))}
              onSelectWeek={onSelectWeek}
              onReviewProgram={onReviewProgram}
            />
          ))}
          {plan.placement === 'bottom' && planBlock}
        </div>
      </div>
    </div>
  );
}
