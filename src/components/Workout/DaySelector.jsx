import { DAYS_OF_WEEK } from '../../constants';
import { getTodayDayName } from '../../utils/date';

/**
 * Day selector with buttons for each day of the week.
 * Green completion dot when done; amber ring when intentionally skipped.
 */
export default function DaySelector({
  currentDay,
  currentWeek,
  actualCurrentWeek,
  weekDates,
  onDayChange,
  isWorkoutComplete,
  isWorkoutPartial,
  isWorkoutMissed,
  workoutProgram,
  userId,
}) {
  const todayDayName = getTodayDayName();

  return (
    <div className="grid grid-cols-7 gap-1.5 pb-2">
      {DAYS_OF_WEEK.map((day, idx) => {
        const dayDate = new Date(weekDates.start);
        dayDate.setDate(dayDate.getDate() + idx);
        const isToday = currentWeek === actualCurrentWeek && day === todayDayName;
        const isSelected = currentDay === day;
        const hasWorkout = workoutProgram?.[currentWeek]?.[day]?.exercises?.length > 0;
        const isDone = hasWorkout && isWorkoutComplete?.(currentWeek, day, userId);
        const isPartial = hasWorkout && isWorkoutPartial?.(currentWeek, day, userId);
        const isMissed = hasWorkout && isWorkoutMissed?.(currentWeek, day, userId);

        return (
          <button
            key={day}
            type="button"
            onClick={() => onDayChange(day)}
            aria-pressed={isSelected}
            aria-label={`${day}${isToday ? ', today' : ''}${isDone ? ', done' : ''}${isMissed && !isDone ? ', skipped' : ''}`}
            className={`relative focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 px-0 py-2 rounded-xl font-medium text-sm text-center transition-all ${
              isSelected
                ? 'bg-gradient-to-r from-orange-500 to-red-500 text-white shadow-lg shadow-orange-500/25'
                : isToday
                  ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                  : isMissed
                    ? 'bg-amber-500/10 text-amber-300 border border-amber-500/25'
                    : 'bg-zinc-800/60 text-zinc-400 hover:bg-zinc-700/60'
            }`}
          >
            <div>{day.slice(0, 3)}</div>
            <div className="text-xs opacity-70">{dayDate.getDate()}</div>
            {isDone && !isPartial && (
              <span
                className={`absolute top-1 right-1 w-2 h-2 rounded-full ${
                  isSelected ? 'bg-white/80' : 'bg-green-400'
                }`}
              />
            )}
            {isDone && isPartial && (
              <span
                className={`absolute top-1 right-1 w-2 h-2 rounded-full ${
                  isSelected ? 'bg-white/80' : 'bg-gradient-to-r from-green-400 to-amber-400'
                }`}
              />
            )}
            {isMissed && !isDone && (
              <span
                className={`absolute top-1 right-1 w-2 h-2 rounded-full ${
                  isSelected ? 'bg-white/70' : 'bg-amber-400'
                }`}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
