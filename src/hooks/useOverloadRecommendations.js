import { useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { logError, ErrorCategory, ErrorSeverity } from '../lib/errorService';

const LOOKBACK_WEEKS = 4;
const EMPTY = { byExercise: {}, lastByExercise: {} };

/**
 * Overload flags for the workout screen.
 *
 * The result is a function of completed history, not of the week being viewed
 * or of how many sets are logged right now, so neither is a dependency.
 * `refreshKey` (the user's completed-day count) is the only re-fetch trigger:
 * recommendations settle once per finished day instead of once per set tap.
 * `currentWeek` must be the ACTUAL program week so the query is bounded in SQL.
 */
export function useOverloadRecommendations({ userId, gymId, currentWeek, refreshKey }) {
  const [overload, setOverload] = useState(EMPTY);

  useEffect(() => {
    if (!gymId || !userId) return undefined;
    let isCancelled = false;

    const load = async () => {
      try {
        const result = await db.getOverloadRecommendations(userId, gymId, LOOKBACK_WEEKS, { currentWeek });
        if (isCancelled) return;
        setOverload({
          byExercise: result?.byExercise || {},
          lastByExercise: result?.lastByExercise || {},
        });
      } catch (error) {
        // Recommendations are decoration; keep whatever we showed before.
        if (isCancelled) return;
        logError(db, {
          category: ErrorCategory.DATABASE,
          message: 'Failed to load overload recommendations',
          severity: ErrorSeverity.WARNING,
          userId,
          component: 'useOverloadRecommendations',
          operation: 'getOverloadRecommendations',
          originalError: error,
        });
      }
    };

    load();

    return () => {
      isCancelled = true;
    };
  }, [userId, gymId, currentWeek, refreshKey]);

  return {
    byExercise: overload.byExercise,
    lastByExercise: overload.lastByExercise,
    count: Object.keys(overload.byExercise).length,
  };
}
