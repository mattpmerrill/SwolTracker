import { DAYS_OF_WEEK } from '../../constants';
import { dayState, dayStatus } from '../../utils/sessionView';
import { FOCUS_RING } from '../ui/styles';

/** A shape per state, so none of them rests on colour alone. */
function Marker({ marker, selected }) {
  if (marker === 'done') return <span className={`w-3.5 h-0.5 rounded-full ${selected ? 'bg-ground' : 'bg-chalk'}`} />;
  if (marker === 'partial') {
    // Half solid, half dots.
    return (
      <span className="w-3.5 h-0.5 flex justify-between items-center">
        <span className={`w-2 h-0.5 ${selected ? 'bg-ground' : 'bg-chalk'}`} />
        <span className={`w-0.5 h-0.5 ${selected ? 'bg-ground' : 'bg-chalk'}`} />
        <span className={`w-0.5 h-0.5 ${selected ? 'bg-ground' : 'bg-chalk'}`} />
      </span>
    );
  }
  if (marker === 'unlogged') {
    return <span className={`w-[7px] h-[7px] rotate-45 border-[1.5px] ${selected ? 'border-ground' : 'border-warn'}`} />;
  }
  if (marker === 'skipped') {
    return <span className={`text-xs leading-none font-bold ${selected ? 'text-ground' : 'text-warn'}`}>×</span>;
  }
  return null;
}

/**
 * The seven days of the viewed week. The selected day is chalk; today is outlined (and keeps an
 * ember dot when selected), rest days are dim, and done, partial, not logged and skipped have their
 * own marks.
 */
export default function DaySelector({
  currentDay,
  currentWeek,
  actualCurrentWeek,
  todayDayName,
  todayDate,
  programStartDate,
  weekDates,
  onDayChange,
  isWorkoutComplete,
  isWorkoutPartial,
  isWorkoutMissed,
  getCompletionPercentage,
  workoutProgram,
  userId,
}) {
  return (
    <div className="grid grid-cols-7 gap-1 -mx-2">
      {DAYS_OF_WEEK.map((day, idx) => {
        const dayDate = new Date(weekDates.start);
        dayDate.setDate(dayDate.getDate() + idx);
        const isToday = currentWeek === actualCurrentWeek && day === todayDayName;
        const isSelected = currentDay === day;
        const { marker, rest, label } = dayState({
          weekPlanned: workoutProgram?.[currentWeek] !== undefined,
          status: dayStatus({
            week: currentWeek,
            day,
            programStartDate,
            todayDate,
            workout: workoutProgram?.[currentWeek]?.[day],
            isDone: Boolean(isWorkoutComplete?.(currentWeek, day, userId)),
            isPartial: Boolean(isWorkoutPartial?.(currentWeek, day, userId)),
            isMissed: Boolean(isWorkoutMissed?.(currentWeek, day, userId)),
            hasLogs: getCompletionPercentage?.(currentWeek, day, userId) > 0,
          }),
          isToday,
        });

        return (
          <button
            key={day}
            type="button"
            onClick={() => onDayChange(day)}
            aria-pressed={isSelected}
            aria-label={`${day}${label}`}
            className={`relative h-14 flex flex-col items-center justify-center rounded-control border transition-colors ${FOCUS_RING} ${
              isSelected
                ? 'bg-chalk border-chalk text-ground'
                : `text-ash hover:bg-raise-2 ${isToday ? 'border-edge' : 'border-transparent'}`
            }`}
          >
            <span className="text-xs leading-tight">{day.slice(0, 3)}</span>
            <span className={`type-figure text-[17px] leading-tight ${
              isSelected ? 'font-bold' : rest ? 'text-ash font-normal' : 'text-chalk font-semibold'
            }`}
            >
              {dayDate.getDate()}
            </span>
            <span aria-hidden="true" className="absolute bottom-1 h-2 flex items-center justify-center">
              {marker
                ? <Marker marker={marker} selected={isSelected} />
                : isToday && <span className="w-1.5 h-1.5 rounded-full bg-ember" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
