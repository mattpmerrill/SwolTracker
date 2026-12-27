import { useCallback, useEffect, useRef, useState } from 'react';
import { celebrateWorkout } from '../lib/celebrate';

/**
 * The moment a workout is finished by a press on the day being viewed. `justFinished` lets the result
 * animate in and take focus; the confetti waits for the save. Both belong to that visit to the day: on
 * another day, or once the workout is reopened, a save that lands late is not cheered.
 * `toggle(fillMissing)` resolves true when a full workout was saved or queued.
 */
export function useFinishMoment(dayKey, toggle) {
  // The day itself, not a flag: the next day renders once before the effect below clears this.
  const [finishedDay, setFinishedDay] = useState(null);
  const moment = useRef(null);

  const clear = useCallback(() => {
    moment.current = null;
    setFinishedDay(null);
  }, []);

  // On leaving the day, so that coming back to it is not taken for finishing it again.
  useEffect(() => clear, [dayKey, clear]);

  const finish = async (fillMissing) => {
    const mine = {};
    moment.current = mine;
    setFinishedDay(dayKey);
    const finishedInFull = await toggle(fillMissing);
    if (finishedInFull && moment.current === mine) celebrateWorkout();
  };

  const reopen = () => {
    clear();
    return toggle(true);
  };

  return { justFinished: finishedDay === dayKey, finish, reopen };
}
