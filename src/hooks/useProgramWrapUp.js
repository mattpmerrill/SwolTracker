import { useMemo } from 'react';
import {
  decideProgramWrapUp,
  describeProgramComplete,
  describeWrapUpCard,
  summarizeCycleSessions,
  WRAP_UP,
} from '../lib/programWrapUp';

/**
 * The wrap-up decision for the actual current week and the text for whichever surface it calls for,
 * so the workout screen only chooses where to put them. `card` is set for the wrap-up card,
 * `complete` for the "Program complete" state, both null otherwise. Built from data already in
 * memory: no request.
 */
export function useProgramWrapUp({
  cyclesLoaded,
  cyclePosition,
  weekSummary,
  todayDayName,
  isOwner,
  actualCurrentWeek,
  workoutProgram,
  programStartDate,
  isDayDone,
}) {
  const decision = useMemo(
    () => decideProgramWrapUp({ cyclesLoaded, position: cyclePosition, weekSummary, todayDayName }),
    [cyclesLoaded, cyclePosition, weekSummary, todayDayName],
  );

  const card = useMemo(
    () => (decision.kind === WRAP_UP.DUE ? describeWrapUpCard({ decision, isOwner }) : null),
    [decision, isOwner],
  );

  const complete = useMemo(() => {
    if (decision.kind !== WRAP_UP.COMPLETE) return null;
    const sessions = summarizeCycleSessions({ cycle: decision.cycle, actualCurrentWeek, workoutProgram, isDayDone });
    return describeProgramComplete({ decision, position: cyclePosition, sessions, programStartDate, isOwner });
  }, [decision, cyclePosition, actualCurrentWeek, workoutProgram, programStartDate, isDayDone, isOwner]);

  return { decision, card, complete };
}
