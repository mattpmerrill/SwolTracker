import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../components/Toast';
import { useWorkoutLogger } from '../hooks/useWorkoutLogger';
import { exerciseLogFromRows } from '../lib/bootstrapLogs';
import { createWeekLoader } from '../lib/weekLoader';
import { db } from '../lib/supabase';
import { noteDayMissed } from '../lib/checkin';
import { CHECKIN_SHELVED } from '../../shared/checkin-contract';
import { useProgram } from './ProgramContext';

const WorkoutLogContext = createContext(null);

/**
 * Workout log domain: set logging, completion, missed days, derived percentages.
 * Depends on ProgramContext for week/day/program/gym and on the authenticated
 * user id for log keys.
 *
 * Bootstrap hydrates a recent week window of set logs (Phase 1.4). When the user
 * navigates to an older week outside that window, we fetch and merge those rows.
 */
export function WorkoutLogProvider({ children, currentUser, bundle }) {
  const toast = useToast();
  const { currentWeek, currentDay, workoutProgram, gymId } = useProgram();
  const [logFromWeek, setLogFromWeek] = useState(bundle?.logFromWeek ?? 1);
  const loader = useRef(null);
  // Asked before a finish. Reading is the loader's business (see lib/weekLoader).
  const ensureWeekLoaded = useCallback(
    (week) => loader.current?.check(week, logFromWeek) ?? (week >= logFromWeek || 'loading'),
    [logFromWeek],
  );

  const {
    exerciseLog,
    setExerciseLog,
    addWeeks,
    checkpoint,
    completedWorkouts,
    setCompletedWorkouts,
    missedWorkouts,
    setMissedWorkouts,
    logSet,
    isSetLogged,
    getCompletionPercentage,
    getTotalCompletedSets,
    getTotalCompletedWorkouts,
    isWorkoutComplete,
    getWorkoutCompletion,
    isWorkoutPartial,
    toggleWorkoutComplete,
    isWorkoutMissed,
    getMissedReason,
    markWorkoutMissed: logMissedDay,
    clearWorkoutMissed,
  } = useWorkoutLogger({
    currentUser,
    currentWeek,
    currentDay,
    workoutProgram,
    gymId,
    toast,
    loadMark: bundle?.loadMark ?? null,
    ensureWeekLoaded,
  });

  // Marking a day missed also tells Chad, who may offer to move the workout to a rest day. That ping
  // is fire and forget (and only for users who turned the check-in on): the skip already succeeded,
  // so it never blocks and never shows an error. Shelved check-ins skip it entirely.
  const markWorkoutMissed = useCallback(async (...args) => {
    const logged = await logMissedDay(...args);
    const [week, day] = args;
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (logged && gymId && online && !CHECKIN_SHELVED) noteDayMissed({ db, userId: currentUser, week, day });
    return logged;
  }, [logMissedDay, gymId, currentUser]);

  // Hydrate from bootstrap once the ready bundle arrives / reloads.
  useEffect(() => {
    if (!bundle || bundle.kind === 'onboarding') return;
    setExerciseLog(bundle.exerciseLog || {});
    setCompletedWorkouts(bundle.completedWorkouts || {});
    setMissedWorkouts(bundle.missedWorkouts || {});
    setLogFromWeek(bundle.logFromWeek ?? 1);
  }, [bundle, setExerciseLog, setCompletedWorkouts, setMissedWorkouts]);

  // Set logs older than the bootstrap window (or all of them, if that read failed).
  useEffect(() => {
    if (!gymId) return undefined;
    const weeks = createWeekLoader({
      loadedFrom: bundle?.logFromWeek ?? 1,
      read: (fromWeek, toWeek) => db.getWorkoutLogsInWeekRange(gymId, fromWeek, toWeek),
      mark: checkpoint,
      onLoaded: (rows, fromWeek, toWeek, mark) => {
        addWeeks(exerciseLogFromRows(rows), fromWeek, toWeek, mark);
        setLogFromWeek(fromWeek);
      },
    });
    loader.current = weeks;
    window.addEventListener('online', weeks.retry);
    return () => {
      window.removeEventListener('online', weeks.retry);
      weeks.dispose();
      loader.current = null;
    };
  }, [gymId, bundle, addWeeks, checkpoint]);

  useEffect(() => {
    if (Number.isFinite(currentWeek)) loader.current?.ensure(currentWeek);
  }, [gymId, bundle, currentWeek]);

  const value = useMemo(() => ({
    exerciseLog,
    setExerciseLog,
    completedWorkouts,
    setCompletedWorkouts,
    missedWorkouts,
    setMissedWorkouts,
    logFromWeek,
    logSet,
    isSetLogged,
    getCompletionPercentage,
    getTotalCompletedSets,
    getTotalCompletedWorkouts,
    isWorkoutComplete,
    getWorkoutCompletion,
    isWorkoutPartial,
    toggleWorkoutComplete,
    isWorkoutMissed,
    getMissedReason,
    markWorkoutMissed,
    clearWorkoutMissed,
  }), [
    exerciseLog,
    setExerciseLog,
    completedWorkouts,
    setCompletedWorkouts,
    missedWorkouts,
    setMissedWorkouts,
    logFromWeek,
    logSet,
    isSetLogged,
    getCompletionPercentage,
    getTotalCompletedSets,
    getTotalCompletedWorkouts,
    isWorkoutComplete,
    getWorkoutCompletion,
    isWorkoutPartial,
    toggleWorkoutComplete,
    isWorkoutMissed,
    getMissedReason,
    markWorkoutMissed,
    clearWorkoutMissed,
  ]);

  return (
    <WorkoutLogContext.Provider value={value}>
      {children}
    </WorkoutLogContext.Provider>
  );
}

export function useWorkoutLog() {
  const ctx = useContext(WorkoutLogContext);
  if (!ctx) {
    throw new Error('useWorkoutLog must be used within WorkoutLogProvider');
  }
  return ctx;
}
