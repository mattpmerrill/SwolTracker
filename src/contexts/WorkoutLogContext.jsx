import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../components/Toast';
import { useWorkoutLogger } from '../hooks/useWorkoutLogger';
import { exerciseLogFromRows } from '../lib/bootstrapLogs';
import { loadQueue } from '../lib/offlineQueue';
import { coverRead, layQueuedOver, takeBack } from '../lib/queuedView';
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
  const [logFromWeek, setLogFromWeek] = useState(1);
  const fetchInFlight = useRef(null);
  // What the queued writes of the last load cover on the screen (see queuedView).
  const laid = useRef([]);

  const {
    exerciseLog,
    setExerciseLog,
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
    const shown = layQueuedOver({
      exerciseLog: bundle.exerciseLog || {},
      completedWorkouts: bundle.completedWorkouts || {},
      missedWorkouts: bundle.missedWorkouts || {},
    }, loadQueue(), { userId: currentUser, gymId: bundle.gymId });
    laid.current = shown.laid;
    setExerciseLog(shown.state.exerciseLog);
    setCompletedWorkouts(shown.state.completedWorkouts);
    setMissedWorkouts(shown.state.missedWorkouts);
    setLogFromWeek(bundle.logFromWeek ?? 1);
  }, [bundle, currentUser, setExerciseLog, setCompletedWorkouts, setMissedWorkouts]);

  /** A queued write the server refused for good: what it covered since the last load shows again. */
  const dropRefusedWrite = useCallback((write) => {
    const entries = laid.current;
    const undo = (part) => (shown) => takeBack({ exerciseLog: {}, completedWorkouts: {}, missedWorkouts: {}, [part]: shown }, entries, write)[part];
    setExerciseLog(undo('exerciseLog'));
    setCompletedWorkouts(undo('completedWorkouts'));
    setMissedWorkouts(undo('missedWorkouts'));
  }, [setExerciseLog, setCompletedWorkouts, setMissedWorkouts]);

  // Lazy-load set logs when navigating earlier than the bootstrap window.
  useEffect(() => {
    if (!gymId || !Number.isFinite(currentWeek)) return;
    if (currentWeek >= logFromWeek) return;

    const fromWeek = currentWeek;
    const toWeek = logFromWeek - 1;
    const key = `${gymId}:${fromWeek}-${toWeek}`;
    if (fetchInFlight.current === key) return;
    fetchInFlight.current = key;

    let cancelled = false;
    (async () => {
      try {
        const rows = await db.getWorkoutLogsInWeekRange(gymId, fromWeek, toWeek);
        if (cancelled) return;
        const partial = exerciseLogFromRows(rows);
        laid.current = coverRead(laid.current, partial);
        setExerciseLog((prev) => ({ ...partial, ...prev }));
        setLogFromWeek(fromWeek);
      } catch (error) {
        console.error('Error lazy-loading workout logs:', error);
      } finally {
        if (fetchInFlight.current === key) fetchInFlight.current = null;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [gymId, currentWeek, logFromWeek, setExerciseLog]);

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
    dropRefusedWrite,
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
    dropRefusedWrite,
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
