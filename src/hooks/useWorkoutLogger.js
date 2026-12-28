import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { db } from '../lib/supabase';
import { ErrorCategory, reportWriteFailure } from '../lib/errorService';
import { describeWriteFailure } from '../lib/writeErrors';
import { getExerciseLogKey } from '../utils/workout';
import { OP, describeRefusal, planFinish } from '../lib/dayLanes';
import { getWriteLanes } from '../lib/writeLanes';

const COMPONENT = 'useWorkoutLogger.js';
const KEPT = new Set(['saved', 'queued']);

/**
 * Hook for managing workout set logging, completion, and missed-day tracking.
 *
 * Every press goes into the day's write lane (ADR-011). What is returned is the server's data
 * (`setExerciseLog` and friends hold it, read at `loadedAt`) with the lane's writes on top, so the
 * screen follows each write's outcome without being told: a confirmed one stays, a refused one goes.
 */
export function useWorkoutLogger({
  currentUser, currentWeek, currentDay, workoutProgram, gymId, toast,
  loadedAt = null, ensureWeekLoaded = null, lanes = getWriteLanes(),
}) {
  const [serverLog, setExerciseLog] = useState({});
  const [serverCompletions, setCompletedWorkouts] = useState({});
  /** Map of `${userId}-${week}-${day}` → { reason: string|null } */
  const [serverMissed, setMissedWorkouts] = useState({});
  const [revision, setRevision] = useState(0);
  const [openedAt] = useState(() => lanes.now());
  const since = loadedAt ?? openedAt;
  const presses = useRef({});

  // Read from storage each time, so a press sees what another tab has queued.
  const readView = useCallback(() => lanes.view(
    { exerciseLog: serverLog, completedWorkouts: serverCompletions, missedWorkouts: serverMissed },
    { userId: currentUser, gymId, since },
  ), [lanes, serverLog, serverCompletions, serverMissed, currentUser, gymId, since]);
  // `revision` moves when the lanes do, which React cannot see.
  const view = useMemo(() => ({ ...readView(), revision }), [readView, revision]);
  const { exerciseLog, completedWorkouts, missedWorkouts } = view;

  const fail = useCallback((operation, { error = null, userMessage, context, quiet = false }) => {
    const { message, context: details, sessionExpired } = describeWriteFailure(operation, error);
    return reportWriteFailure({
      db,
      toast: quiet ? null : toast,
      userId: currentUser,
      component: COMPONENT,
      operation,
      message,
      userMessage: sessionExpired ? null : userMessage,
      originalError: error,
      category: sessionExpired ? ErrorCategory.AUTH : ErrorCategory.DATABASE,
      errorType: sessionExpired ? 'session_expired' : 'save_failed',
      context: { ...context, ...details },
    });
  }, [currentUser, toast]);

  // The server refused a write. The screen has already followed; this says so, once per press.
  const said = useRef(new Set());
  const report = useRef(null);
  useEffect(() => {
    report.current = ({ op, dropped, error, waited }) => {
      if (op.userId !== currentUser) return;
      const { operation, message } = describeRefusal(op, { dropped, waited });
      const press = op.group ?? op.id;
      const first = !said.current.has(press);
      said.current.add(press);
      fail(operation, {
        error,
        userMessage: message,
        quiet: waited || !first,
        context: { week: op.week, day: op.day, ...(op.kind === OP.SET && { exerciseIndex: op.exerciseIndex, setIndex: op.setIndex }) },
      });
      if (waited && first) toast?.warning?.(message);
    };
  });

  useEffect(() => {
    const unsubscribe = lanes.subscribe((event) => {
      if (event.type === 'refused') report.current?.(event);
      setRevision((n) => n + 1);
    });
    // Whatever moved before this subscribed.
    setRevision((n) => n + 1);
    return unsubscribe;
  }, [lanes]);

  /** Says what became of a press that could not be sent. Refusals are reported as they happen. */
  const announce = useCallback(async (outcome, operation, context) => {
    if (outcome.reason === 'auth') {
      await fail(operation, { error: outcome.error, context });
    } else if (outcome.status === 'unsaved') {
      toast?.warning?.('Not saved yet. Keep this page open until it syncs.');
    } else if (outcome.status === 'queued' && outcome.first && ['offline', 'network'].includes(outcome.reason)) {
      toast?.info?.('Saved on this phone. Will sync when you have signal.');
    }
  }, [fail, toast]);

  // No gym yet (the profile or gym load failed or is still running): a write needs one, so say so
  // instead of showing something that was never stored.
  const refuseWithoutGym = useCallback((operation, userMessage, context) => reportWriteFailure({
    db,
    toast,
    userId: currentUser,
    component: COMPONENT,
    operation,
    message: `${operation} not saved: no gym is loaded`,
    userMessage,
    category: ErrorCategory.DATABASE,
    context: { reason: 'no_gym', ...context },
  }), [currentUser, toast]);

  const logSet = useCallback(async (exerciseIndex, setIndex, data) => {
    const context = { week: currentWeek, day: currentDay, exerciseIndex, setIndex };
    if (!gymId) {
      await refuseWithoutGym('logSet', 'Could not save that set yet. Reload the app and try again.', context);
      return;
    }
    const previous = readView().exerciseLog[getExerciseLogKey(currentUser, currentWeek, currentDay, exerciseIndex, setIndex)];
    const wasCompleted = previous?.completed || false;
    const entry = {
      actualWeight: data.actualWeight ?? data.prescribedWeight ?? data.weight ?? null,
      prescribedWeight: data.prescribedWeight ?? data.weight ?? null,
      actualReps: data.actualReps ?? data.reps ?? null,
      prescribedReps: data.prescribedReps ?? data.reps ?? null,
      // Taps toggle; a caller that must never un-log (a block score re-save) passes completed: true.
      completed: data.completed ?? !wasCompleted,
      exerciseName: data.exerciseName ?? previous?.exerciseName ?? null,
    };
    const outcome = await lanes.press([{
      kind: OP.SET,
      userId: currentUser,
      gymId,
      week: currentWeek,
      day: currentDay,
      exerciseIndex,
      setIndex,
      exerciseName: data.exerciseName || `Exercise ${exerciseIndex + 1}`,
      entry,
      was: wasCompleted,
    }]);
    await announce(outcome, 'logSet', context);
  }, [lanes, currentUser, gymId, currentWeek, currentDay, readView, announce, refuseWithoutGym]);

  const isSetLogged = useCallback((exerciseIndex, setIndex, targetUserId = currentUser) => {
    return exerciseLog[getExerciseLogKey(targetUserId, currentWeek, currentDay, exerciseIndex, setIndex)]?.completed;
  }, [currentWeek, currentDay, exerciseLog, currentUser]);

  const getCompletionPercentage = useCallback((week, day, targetUserId = currentUser) => {
    if (!workoutProgram[week]?.[day]?.exercises) return 0;
    const totalSets = workoutProgram[week][day].exercises.reduce((acc, ex) => acc + ex.sets, 0);
    if (totalSets === 0) return 0;
    let completed = 0;
    workoutProgram[week][day].exercises.forEach((ex, ei) => {
      for (let si = 0; si < ex.sets; si++) {
        if (exerciseLog[getExerciseLogKey(targetUserId, week, day, ei, si)]?.completed) completed++;
      }
    });
    return Math.round((completed / totalSets) * 100);
  }, [workoutProgram, exerciseLog, currentUser]);

  const getTotalCompletedSets = useCallback((userId = currentUser) => {
    return Object.keys(exerciseLog).filter(k => k.startsWith(userId) && exerciseLog[k]?.completed).length;
  }, [exerciseLog, currentUser]);

  const getTotalCompletedWorkouts = useCallback((userId = currentUser) => {
    return Object.keys(completedWorkouts).filter(k => k.startsWith(userId) && completedWorkouts[k]).length;
  }, [completedWorkouts, currentUser]);

  const isWorkoutComplete = useCallback((week, day, targetUserId = currentUser) => {
    return !!completedWorkouts[`${targetUserId}-${week}-${day}`];
  }, [completedWorkouts, currentUser]);

  const getWorkoutCompletion = useCallback((week, day, targetUserId = currentUser) => {
    return completedWorkouts[`${targetUserId}-${week}-${day}`] || null;
  }, [completedWorkouts, currentUser]);

  const isWorkoutPartial = useCallback((week, day, targetUserId = currentUser) => {
    return completedWorkouts[`${targetUserId}-${week}-${day}`]?.type === 'partial';
  }, [completedWorkouts, currentUser]);

  const isWorkoutMissed = useCallback((week, day, targetUserId = currentUser) => {
    return !!missedWorkouts[`${targetUserId}-${week}-${day}`];
  }, [missedWorkouts, currentUser]);

  const getMissedReason = useCallback((week, day, targetUserId = currentUser) => {
    return missedWorkouts[`${targetUserId}-${week}-${day}`]?.reason ?? null;
  }, [missedWorkouts, currentUser]);

  /**
   * Finishes the day, or reopens a finished one. Resolves true when a full workout was saved or
   * queued and no later press reopened it.
   */
  const toggleWorkoutComplete = useCallback(async (week, day, fillMissing = true) => {
    const key = `${currentUser}-${week}-${day}`;
    const current = readView();
    const wasComplete = Boolean(current.completedWorkouts[key]);
    const operation = wasComplete ? 'unmarkWorkoutComplete' : 'markWorkoutComplete';
    if (!gymId) {
      await refuseWithoutGym(operation, 'Could not update workout completion. Try again.', { week, day });
      return false;
    }
    const target = { userId: currentUser, gymId, week, day };
    const fill = fillMissing !== false;
    // Filling a week whose sets have not loaded would write the plan over what is saved there.
    if (!wasComplete && fill && ensureWeekLoaded && !ensureWeekLoaded(week)) {
      toast?.info?.('Still loading that week. Try again in a moment.');
      return false;
    }
    const ops = wasComplete
      ? [{ ...target, kind: OP.REOPEN }]
      : planFinish({
        plan: workoutProgram[week]?.[day],
        view: current,
        fill,
        target,
        group: `${lanes.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      });

    const mine = (presses.current[key] ?? 0) + 1;
    presses.current[key] = mine;
    const outcome = await lanes.press(ops);
    await announce(outcome, operation, { week, day });
    return ops.at(-1).completionType === 'full' && KEPT.has(outcome.status) && presses.current[key] === mine;
  }, [lanes, currentUser, gymId, workoutProgram, ensureWeekLoaded, readView, announce, refuseWithoutGym, toast]);

  const markWorkoutMissed = useCallback(async (week, day, reason = null) => {
    const key = `${currentUser}-${week}-${day}`;
    if (readView().completedWorkouts[key]) {
      toast?.error?.('Unmark complete before logging a skip.');
      return false;
    }
    if (!gymId) {
      await refuseWithoutGym('logMissedDay', 'Could not log that skip. Try again.', { week, day });
      return false;
    }
    const outcome = await lanes.press([{ kind: OP.SKIP, userId: currentUser, gymId, week, day, reason }]);
    await announce(outcome, 'logMissedDay', { week, day, reason });
    if (outcome.status === 'refused') return false;
    if (KEPT.has(outcome.status) && outcome.reason !== 'auth') {
      toast?.success?.(reason ? `Logged ${day} as skipped (${reason}).` : `Logged ${day} as skipped.`);
    }
    return true;
  }, [lanes, currentUser, gymId, readView, announce, refuseWithoutGym, toast]);

  const clearWorkoutMissed = useCallback(async (week, day) => {
    if (!readView().missedWorkouts[`${currentUser}-${week}-${day}`]) return true;
    if (!gymId) {
      await refuseWithoutGym('clearMissedDay', 'Could not undo that skip. Try again.', { week, day });
      return false;
    }
    const outcome = await lanes.press([{ kind: OP.UNSKIP, userId: currentUser, gymId, week, day }]);
    await announce(outcome, 'clearMissedDay', { week, day });
    if (outcome.status === 'refused') return false;
    if (KEPT.has(outcome.status) && outcome.reason !== 'auth') toast?.success?.(`Cleared skip for ${day}.`);
    return true;
  }, [lanes, currentUser, gymId, readView, announce, refuseWithoutGym, toast]);

  return {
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
    markWorkoutMissed,
    clearWorkoutMissed,
  };
}
