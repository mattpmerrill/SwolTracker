import { DAYS_OF_WEEK } from '../../constants';
import { dayState, dayStatus } from '../../utils/sessionView';
import DayMark from '../ui/DayMark';
import { FOCUS_RING } from '../ui/styles';

const MARK = { done: 'done', partial: 'partial', unlogged: 'unlogged', skipped: 'missed' };

/**
 * The seven days of the viewed week. The selected day is chalk; today is outlined (and keeps an
 * ember dot when selected), rest days are dim, a finished day is tinted green, and done, partial, not
 * logged and skipped have their own marks.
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
            className={`relative h-[62px] pb-3 flex flex-col items-center justify-center rounded-control border transition-colors ${FOCUS_RING} ${
              isSelected
                ? 'bg-chalk border-chalk text-ground'
                : `text-ash hover:bg-raise-2 ${marker === 'done' ? 'bg-done/15' : ''} ${isToday ? 'border-edge' : 'border-transparent'}`
            }`}
          >
            <span className="text-xs leading-tight">{day.slice(0, 3)}</span>
            <span className={`type-figure text-[17px] leading-tight ${
              isSelected ? 'font-bold' : rest ? 'text-ash font-normal' : 'text-chalk font-semibold'
            }`}
            >
              {dayDate.getDate()}
            </span>
            <span aria-hidden="true" className="absolute bottom-1 h-3 flex items-center justify-center">
              {marker
                ? <DayMark state={MARK[marker]} onChalk={isSelected} className="w-3 h-3" />
                : isToday && <span className="w-1.5 h-1.5 rounded-full bg-ember" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
