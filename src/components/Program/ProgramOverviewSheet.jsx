import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { BUTTON, FOCUS_RING } from '../ui/styles';
import { DAYS_OF_WEEK } from '../../constants';
import { buildProgramOverview, describePlanProgramAction, describeWeekRow } from '../../lib/programOverviewSheet';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Shape tells the states apart; color only repeats it.
function Mark({ state }) {
  if (state === 'rest') return <span className="w-1.5 h-1.5 rounded-full bg-ash" />;
  return (
    <svg viewBox="0 0 16 16" className="w-4 h-4">
      {state === 'done' && <circle cx="8" cy="8" r="7" className="fill-chalk" />}
      {state === 'partial' && (
        <>
          <circle cx="8" cy="8" r="6.25" className="fill-none stroke-chalk" strokeWidth="1.5" />
          <path d="M1.75 8a6.25 6.25 0 0 0 12.5 0Z" className="fill-chalk" />
        </>
      )}
      {state === 'unlogged' && <path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" className="fill-none stroke-warn" strokeWidth="1.75" strokeLinejoin="round" />}
      {state === 'missed' && <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" className="stroke-warn" strokeWidth="2.25" strokeLinecap="round" />}
      {state === 'planned' && <circle cx="8" cy="8" r="6.25" className="fill-none stroke-edge" strokeWidth="1.5" />}
    </svg>
  );
}

// Seven entries with Today: four columns on a phone, so none is left alone on a line.
const LEGEND = [['done', 'Done'], ['partial', 'Part done'], ['unlogged', 'Not logged'], ['missed', 'Skipped'], ['planned', 'Planned'], ['rest', 'Rest']];
const COLUMNS = 'grid grid-cols-[5.25rem_repeat(7,minmax(0,1fr))] items-center';

function WeekRow({ week, onSelect }) {
  const training = week.days.filter((day) => day.state !== 'rest');
  // "Week 2 of 4" repeats the program's length on every row; the group header already says it.
  const shortLabel = week.label.replace(/ of \d+$/, '');
  return (
    <li data-current-week={week.isCurrent || undefined} className="border-b border-line">
      <button
        type="button"
        onClick={() => onSelect(week.week)}
        aria-label={describeWeekRow(week)}
        className={`w-full text-left px-5 py-1 -outline-offset-2 hover:bg-raise-2 ${week.isCurrent ? 'bg-raise-2' : ''} ${FOCUS_RING}`}
      >
        <span className={`${COLUMNS} min-h-10`}>
          <span className="min-w-0">
            <span className={`block text-sm leading-tight ${week.isCurrent ? 'font-bold' : 'font-semibold'}`}>{shortLabel}</span>
            {week.dateRange && week.dateRange !== week.label && (
              <span className="block text-xs leading-tight text-ash">{week.dateRange}</span>
            )}
            {week.isCurrent && <span className="block text-xs leading-tight text-ash">This week</span>}
          </span>
          {week.hasProgram
            ? week.days.map((day) => (
              <span key={day.day} className="relative h-9 flex items-center justify-center">
                <Mark state={day.state} />
                {day.isToday && <span className="absolute bottom-0 w-3.5 h-0.5 rounded-full bg-ember" />}
              </span>
            ))
            : <span className="col-span-7 text-sm text-ash text-center">Not planned</span>}
        </span>
        {week.isCurrent && training.length > 0 && (
          <span className="mt-1 block text-sm text-ash lg:grid lg:grid-cols-2 lg:gap-x-6">
            {training.map((day) => (
              <span key={day.day} className="flex">
                <span className={`w-13 shrink-0 ${day.isToday ? 'text-ember font-semibold' : 'text-chalk'}`}>{day.isToday ? 'Today' : day.day.slice(0, 3)}</span>
                <span className="min-w-0 truncate">{day.focus}</span>
              </span>
            ))}
          </span>
        )}
      </button>
    </li>
  );
}

// The whole-program builder's front door. Loud when the lifter is on no program (it is why they came),
// quiet inside one.
function PlanProgramButton({ action, onClick }) {
  return (
    <button
      type="button"
      data-testid="program-plan-open"
      onClick={onClick}
      className={`w-full ${BUTTON[action.prominent ? 'primary' : 'secondary']}`}
    >
      {action.label}
    </button>
  );
}

function Group({ group, open, onToggle, onSelectWeek, onReviewProgram }) {
  const bodyId = useId();
  const sessions = group.sessionsPlanned > 0 ? `${group.sessionsDone} of ${group.sessionsPlanned} sessions done` : 'No sessions planned';
  return (
    <section>
      <h3>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className={`w-full flex items-center gap-3 px-5 pt-3 text-left -outline-offset-2 ${group.canReview ? '' : 'pb-3'} ${FOCUS_RING}`}
        >
          <span className="min-w-0 flex-1 block">
            <span className="block text-xl font-bold leading-tight break-words">{group.title}</span>
            <span className="block mt-1 text-sm text-ash">
              {[group.progressLabel, group.dateRange].filter(Boolean).join(' \u00b7 ')}
            </span>
            {group.cycle?.goal && <span className="block text-sm text-ash">{group.cycle.goal}</span>}
            <span className="block text-sm text-ash">
              {group.hasWorkouts ? sessions : 'No workouts are planned for these weeks yet.'}
            </span>
          </span>
          <ChevronDown aria-hidden="true" className={`w-5 h-5 shrink-0 text-ash ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {/* Part of the program's heading, and named, so it is never a lone button over the grid. */}
      {group.canReview && (
        <div className="px-5 -mt-1.5">
          <button
            type="button"
            data-testid="program-review-open"
            onClick={() => onReviewProgram(group.cycle)}
            aria-label={`Review ${group.title}`}
            className={`min-h-11 text-sm font-semibold text-chalk underline underline-offset-4 rounded ${FOCUS_RING}`}
          >
            Review this program
          </button>
        </div>
      )}
      {open && (
        <div id={bodyId}>
          <div aria-hidden="true" className={`${COLUMNS} sticky top-0 z-10 bg-raise px-5 py-0.5 text-xs text-ash border-b border-line`}>
            <span />
            {DAYS_OF_WEEK.map((day) => <span key={day} className="text-center">{day.slice(0, 3)}</span>)}
          </div>
          <ul>
            {group.weeks.map((week) => <WeekRow key={week.week} week={week} onSelect={onSelectWeek} />)}
          </ul>
        </div>
      )}
      {!open && <div className="border-b border-line" />}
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
  isDayPartial,
  hasDayLogs,
  todayDayName,
  todayDate,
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
    () => buildProgramOverview({ workoutProgram, cycles, actualCurrentWeek, programStartDate, isDayDone, isDayMissed, isDayPartial, hasDayLogs, todayDayName, todayDate }),
    [workoutProgram, cycles, actualCurrentWeek, programStartDate, isDayDone, isDayMissed, isDayPartial, hasDayLogs, todayDayName, todayDate],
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

  // The current week can sit below the fold of a long program. A week already on screen stays put
  // (the program's heading stays with it); otherwise 'center' puts it mid-sheet, because 'nearest'
  // left a last row flush against the bottom edge, where it read as cut off. Reduced motion gets an
  // instant jump instead of a smooth scroll.
  useEffect(() => {
    const row = dialogRef.current?.querySelector('[data-current-week]');
    const list = row?.closest('[data-weeks]');
    if (!list || row.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    row.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, []);

  const plan = describePlanProgramAction({ isOwner, cycles, cyclesLoaded, actualCurrentWeek });
  const planBlock = plan.action
    ? <PlanProgramButton action={plan.action} onClick={onPlanProgram} />
    : <p className="text-sm text-ash">{plan.note}</p>;

  const emptyNote = cyclesLoaded
    ? 'You are not on a program yet. A program names a block of weeks, like "Week 2 of 4", so you can see where you are in it.'
    : 'Programs could not be loaded right now, so weeks are shown by date.';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-ground/80" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        data-testid="program-overview-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex flex-col w-full max-w-lg lg:max-w-3xl max-h-[96dvh] overflow-hidden bg-raise border border-line rounded-t-sheet sm:rounded-sheet"
      >
        <div className="flex items-center justify-between pl-5 pr-3 py-2 border-b border-line shrink-0">
          <h2 id={titleId} className="type-title text-xl">Your program</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={`w-11 h-11 flex items-center justify-center rounded-control text-ash hover:text-chalk hover:bg-raise-2 ${FOCUS_RING}`}
          >
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>
        {/* The loud action stays under the header instead of in the list: the list scrolls to this week
            when it opens, which would take a button at its top out of sight. */}
        {plan.placement === 'top' && <div className="px-5 py-3 shrink-0 border-b border-line">{planBlock}</div>}
        <div data-weeks className="flex-1 min-h-0 overflow-y-auto pb-4">
          {!cycles?.length && <p className="px-5 pt-4 text-sm text-ash">{emptyNote}</p>}
          {groups.length === 0 && <p className="px-5 pt-3 text-sm text-ash">No weeks have been planned yet.</p>}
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
          {plan.placement === 'bottom' && <div className="px-5 pt-4 lg:max-w-sm">{planBlock}</div>}
        </div>
        {/* The legend sits under the list, so nothing comes between a program's name and its weeks. */}
        <ul aria-hidden="true" className="grid grid-cols-[repeat(4,auto)] justify-between gap-y-1 sm:flex sm:flex-wrap sm:justify-start sm:gap-x-4 px-5 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom,0px))] shrink-0 border-t border-line text-xs text-ash">
          {/* "Part done" can only be drawn when the caller can tell it apart. */}
          {LEGEND.filter(([state]) => state !== 'partial' || isDayPartial).map(([state, word]) => (
            <li key={state} className="flex items-center gap-1.5"><span className="w-4 flex justify-center"><Mark state={state} /></span>{word}</li>
          ))}
          <li className="flex items-center gap-1.5"><span className="w-4 flex justify-center"><span className="w-3.5 h-0.5 rounded-full bg-ember" /></span>Today</li>
        </ul>
      </div>
    </div>
  );
}
