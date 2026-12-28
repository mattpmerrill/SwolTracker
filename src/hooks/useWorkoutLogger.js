import { useState, useCallback, useRef } from 'react';
import { db } from '../lib/supabase';
import { ErrorCategory, reportWriteFailure } from '../lib/errorService';
import { describeWriteFailure } from '../lib/writeErrors';
import { buildMissingWorkoutSetLogs, getExerciseLogKey } from '../utils/workout';
import {
  WRITE_TYPES,
  decideWriteOutcome,
  enqueueWrite,
  hasPendingWrite,
  isBrowserOnline,
  keepCarriedWrites,
  loadQueue,
  queueLength,
  requestFlush,
  writeKey,
} from '../lib/offlineQueue';
import { isDaySaving, pressFor, runInTurn, sendInTurn } from '../lib/dayWrites';

function persistOrQueue({ result = null, error = null, enqueue, toast }) {
  const outcome = decideWriteOutcome({
    online: isBrowserOnline(),
    result,
    error,
  });
  if (outcome === 'queue') {
    const before = queueLength();
    enqueue();
    if (before === 0) {
      toast?.info?.('Saved on this phone. Will sync when you have signal.');
    }
  }
  return outcome;
}

/**
 * The ordering rule for the single-key writes (set, skip, undo skip): while the queue holds a
 * write for the same key, a newer write joins the queue (replacing the older one) instead of
 * going out directly. Otherwise the older queued write would replay later and overwrite the newer
 * direct one on the server. A completion touches many keys, so toggleWorkoutComplete uses the
 * broader "anything queued" rule instead.
 * No info toast here: the queue was not empty, so the user has already been told.
 * @returns {boolean} true when the write was queued and the caller must not send it
 */
function queueBehindPending({ type, payload, enqueue }) {
  if (!hasPendingWrite(loadQueue(), writeKey(type, payload))) return false;
  enqueue();
  requestFlush();
  return true;
}

/**
 * Hook for managing workout set logging, completion, and missed-day tracking.
 *
 * Writes are optimistic. The repository throws a classified error on failure:
 * network errors stay on-device and sync later, an expired session (after the
 * repository's one refresh retry) and real DB errors roll back + toast so the
 * UI never lies.
 */
export function useWorkoutLogger({ currentUser, currentWeek, currentDay, workoutProgram, gymId, toast }) {
  const [exerciseLog, setExerciseLog] = useState({});
  const [completedWorkouts, setCompletedWorkouts] = useState({});
  /** Map of `${userId}-${week}-${day}` → { reason: string|null } */
  const [missedWorkouts, setMissedWorkouts] = useState({});
  // What the server last accepted (or the queue holds) for a day with writes in flight: a refused
  // write goes back to this, not to what an earlier, unconfirmed press put on the screen.
  const confirmedDays = useRef({});

  // `failure` is what the write threw (null when it resolved empty). An expired session gets the
  // sign-in-again toast instead of `userMessage`, because retrying the tap cannot help.
  // `quiet` logs a failure the lifter has already pressed past.
  const failWrite = useCallback(async (operation, failure, userMessage, context = {}, { quiet = false } = {}) => {
    const { message, context: details, sessionExpired } = describeWriteFailure(operation, failure);
    await reportWriteFailure({
      db,
      toast: quiet ? null : toast,
      userId: currentUser,
      component: 'useWorkoutLogger.js',
      operation,
      message,
      userMessage: sessionExpired ? null : userMessage,
      originalError: failure,
      category: sessionExpired ? ErrorCategory.AUTH : ErrorCategory.DATABASE,
      errorType: sessionExpired ? 'session_expired' : 'save_failed',
      context: { ...context, ...details },
    });
  }, [currentUser, toast]);

  const logSet = useCallback(async (exerciseIndex, setIndex, data) => {
    const key = getExerciseLogKey(currentUser, currentWeek, currentDay, exerciseIndex, setIndex);
    const previous = exerciseLog[key];
    const wasCompleted = previous?.completed || false;
    const actualWeight = data.actualWeight ?? data.prescribedWeight ?? data.weight ?? null;
    const prescribedWeight = data.prescribedWeight ?? data.weight ?? null;
    const actualReps = data.actualReps ?? data.reps ?? null;
    const prescribedReps = data.prescribedReps ?? data.reps ?? null;
    // Taps toggle; a caller that must never un-log (a block score re-save) passes completed: true.
    const completed = data.completed ?? !wasCompleted;
    const nextEntry = {
      actualWeight,
      prescribedWeight,
      actualReps,
      prescribedReps,
      completed,
      exerciseName: data.exerciseName ?? previous?.exerciseName ?? null,
    };

    setExerciseLog(prev => ({
      ...prev,
      [key]: nextEntry,
    }));

    const rollBack = () => setExerciseLog(prev => {
      // A later tap on this set stands; its own write decides what becomes of it.
      if (prev[key] !== nextEntry) return prev;
      const next = { ...prev };
      if (previous === undefined) {
        delete next[key];
      } else {
        next[key] = previous;
      }
      return next;
    });

    // No gym yet (the profile or gym load failed or is still running): nothing can be saved or queued,
    // because a queued write needs the gym. Say so instead of leaving a tick that was never stored.
    if (!gymId) {
      rollBack();
      await reportWriteFailure({
        db,
        toast,
        userId: currentUser,
        component: 'useWorkoutLogger.js',
        operation: 'logSet',
        message: 'logSet not saved: no gym is loaded',
        userMessage: 'Could not save that set yet. Reload the app and try again.',
        category: ErrorCategory.DATABASE,
        context: { reason: 'no_gym', week: currentWeek, day: currentDay, exerciseIndex, setIndex },
      });
      return;
    }

    const payload = {
      userId: currentUser,
      gymId,
      week: currentWeek,
      day: currentDay,
      exerciseIndex,
      setIndex,
      exerciseName: data.exerciseName || `Exercise ${exerciseIndex + 1}`,
      entry: nextEntry,
    };
    const enqueue = () => enqueueWrite({ type: WRITE_TYPES.LOG_SET, payload });

    if (!isBrowserOnline()) {
      persistOrQueue({ enqueue, toast });
      return;
    }

    const send = () => db.logSet(
      currentUser,
      gymId,
      currentWeek,
      currentDay,
      exerciseIndex,
      setIndex,
      payload.exerciseName,
      nextEntry,
    );
    const dayKey = `${currentUser}-${currentWeek}-${currentDay}`;

    let failure = null;
    let outcome = null;
    if (isDaySaving(dayKey)) {
      // A finish that is still saving may be writing this very set, so this goes after it.
      try {
        outcome = await sendInTurn(dayKey, { type: WRITE_TYPES.LOG_SET, payload }, async () => {
          if (!(await send())) throw new Error('logSet wrote nothing');
        });
      } catch (error) {
        failure = error;
      }
      if (outcome === 'replaced') return;
    } else if (queueBehindPending({ type: WRITE_TYPES.LOG_SET, payload, enqueue })) {
      outcome = 'queue';
    } else {
      try {
        const result = await send();
        outcome = persistOrQueue({ result, enqueue, toast });
      } catch (error) {
        failure = error;
        outcome = persistOrQueue({ error, enqueue, toast });
      }
    }
    if (outcome === 'ack' || outcome === 'queue') return;

    rollBack();
    await failWrite(
      'logSet',
      failure,
      'Could not save that set. Check your connection and try again.',
      { week: currentWeek, day: currentDay, exerciseIndex, setIndex },
    );
  }, [currentUser, gymId, currentWeek, currentDay, exerciseLog, failWrite, toast]);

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
   * Finishes the day, or reopens a finished one. The screen changes at once; the writes of one day
   * reach the server in the order pressed, so the last press wins. Resolves true when a full workout
   * was saved or queued, and no later press reopened it.
   */
  const toggleWorkoutComplete = useCallback(async (week, day, fillMissing = true) => {
    const key = `${currentUser}-${week}-${day}`;
    const wasComplete = completedWorkouts[key] || false;
    const missingSetLogs = buildMissingWorkoutSetLogs(
      workoutProgram[week]?.[day],
      exerciseLog,
      currentUser,
      week,
      day,
    );

    const totalSets = workoutProgram[week]?.[day]?.exercises?.reduce((acc, ex) => acc + (ex.sets || 0), 0) || 0;
    const loggedSets = totalSets - missingSetLogs.length;
    const completionType = !wasComplete && fillMissing === false && missingSetLogs.length > 0
      ? 'partial'
      : 'full';
    const plannedSets = totalSets;
    const nextCompletion = wasComplete ? undefined : { type: completionType, loggedSets, plannedSets };

    const previousCompletion = completedWorkouts[key];
    const previousMissed = missedWorkouts[key];
    const previousLogSnapshot = missingSetLogs.length > 0
      ? Object.fromEntries(missingSetLogs.map(({ key: logKey }) => [logKey, exerciseLog[logKey]]))
      : null;
    if (!isDaySaving(key)) {
      confirmedDays.current[key] = { completion: previousCompletion, missed: previousMissed };
    }
    const confirm = () => {
      confirmedDays.current[key] = {
        completion: nextCompletion,
        missed: wasComplete ? confirmedDays.current[key]?.missed : undefined,
      };
    };

    setCompletedWorkouts(prev => {
      const next = { ...prev };
      if (wasComplete) delete next[key];
      else next[key] = nextCompletion;
      return next;
    });
    if (!wasComplete && previousMissed) {
      setMissedWorkouts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }

    // Fill missing sets only on a full completion. A partial day keeps its un-done sets blank.
    if (missingSetLogs.length > 0 && !wasComplete && fillMissing !== false) {
      setExerciseLog(prev => {
        const next = { ...prev };
        missingSetLogs.forEach(({ key: logKey, logData }) => {
          next[logKey] = logData;
        });
        return next;
      });
    }

    const write = {
      type: wasComplete ? WRITE_TYPES.UNMARK_COMPLETE : WRITE_TYPES.MARK_COMPLETE,
      payload: {
        userId: currentUser,
        gymId,
        week,
        day,
        missingSetLogs: wasComplete ? [] : (fillMissing === false ? [] : missingSetLogs),
        completionType,
        loggedSets,
        plannedSets,
        clearMissed: Boolean(!wasComplete && previousMissed),
      },
    };
    const enqueueComplete = () => enqueueWrite(write);

    if (!gymId) return false;

    const superseded = pressFor(key);
    // The answer once the completion is saved or queued; a write that fails answers false.
    const finishedInFull = !wasComplete && completionType === 'full';

    if (!isBrowserOnline()) {
      persistOrQueue({ enqueue: enqueueComplete, toast });
      confirm();
      return finishedInFull;
    }

    // The step in flight, so a failure is logged against the write that actually broke, and the
    // filled sets the server did not take.
    let operation = wasComplete ? 'unmarkWorkoutComplete' : 'markWorkoutComplete';
    let unsaved = [];
    const send = async () => {
      if (wasComplete) {
        const ok = await db.unmarkWorkoutComplete(currentUser, gymId, week, day);
        if (ok === false) throw new Error('unmarkWorkoutComplete wrote nothing');
      } else {
        if (missingSetLogs.length > 0 && fillMissing !== false) {
          operation = 'logSet.onComplete';
          // All of them are waited for, so no set is still in flight when the next write goes.
          const results = await Promise.allSettled(missingSetLogs.map(async ({ exerciseIndex, setIndex, exerciseName, logData }) => (
            db.logSet(
              currentUser,
              gymId,
              week,
              day,
              exerciseIndex,
              setIndex,
              exerciseName,
              logData,
            )
          )));
          unsaved = missingSetLogs.filter((_, i) => !results[i].value);
          const failed = results.find((r) => r.status === 'rejected');
          if (failed) throw failed.reason;
          if (unsaved.length > 0) throw new Error('logSet wrote nothing');
        }
        if (previousMissed) {
          operation = 'clearMissedDay.onComplete';
          const cleared = await db.clearMissedDay(currentUser, gymId, week, day);
          if (cleared === false) throw new Error('clearMissedDay wrote nothing');
        }
        operation = 'markWorkoutComplete';
        const result = await db.markWorkoutComplete(currentUser, gymId, week, day, completionType, loggedSets, plannedSets);
        if (!result) throw new Error('markWorkoutComplete wrote nothing');
      }
      confirm();
    };

    // Un-ticks the filled sets that did not save, unless the lifter has changed them since.
    const untickUnsaved = () => setExerciseLog(prev => {
      const next = { ...prev };
      for (const { key: logKey, logData } of unsaved) {
        if (next[logKey] !== logData) continue;
        if (previousLogSnapshot[logKey] === undefined) delete next[logKey];
        else next[logKey] = previousLogSnapshot[logKey];
      }
      return next;
    });

    const rollback = async (failure) => {
      // A later press stands whatever happened to this one.
      if (superseded()) {
        untickUnsaved();
        await failWrite(operation, failure, 'Could not save some sets. Check them and try again.', { week, day }, { quiet: unsaved.length === 0 });
        return;
      }
      const confirmed = confirmedDays.current[key];
      setCompletedWorkouts(prev => {
        const next = { ...prev };
        if (confirmed.completion === undefined) {
          delete next[key];
        } else {
          next[key] = confirmed.completion;
        }
        return next;
      });
      if (confirmed.missed) {
        setMissedWorkouts((prev) => ({ ...prev, [key]: confirmed.missed }));
      }
      untickUnsaved();
      await failWrite(operation, failure, 'Could not update workout completion. Try again.', { week, day });
    };

    try {
      if (isDaySaving(key)) {
        const outcome = await sendInTurn(key, write, send);
        if (outcome === 'replaced') return false;
        if (outcome === 'queue') confirm();
      // A completion is not a one-key write: it sends a logSet per missing set and may clear a skip,
      // so the same-key check of queueBehindPending is too narrow. A queued un-log of one of those
      // sets (or a queued skip this clears) would replay after the direct writes and undo them while
      // the screen shows the day done. With anything queued, the completion joins the queue instead;
      // the flush runs in order and the queued completion replays its own set logs, so it lands last.
      // No info toast: the queue was not empty, so the user has already been told.
      } else if (loadQueue().length > 0) {
        enqueueComplete();
        requestFlush();
        confirm();
      } else {
        await runInTurn(key, send);
      }
    } catch (err) {
      // A queued replay re-sends every missing set, so a partial run is safe to repeat.
      const later = superseded();
      const outcome = persistOrQueue({
        error: err,
        // Queued whole, an older completion would replace the newer one; only its sets are kept.
        enqueue: later ? () => keepCarriedWrites(write) : enqueueComplete,
        toast,
      });
      if (outcome !== 'queue') {
        await rollback(err);
        return false;
      }
      confirm();
    }
    return finishedInFull && !superseded();
  }, [currentUser, gymId, completedWorkouts, missedWorkouts, exerciseLog, workoutProgram, failWrite, toast]);

  const markWorkoutMissed = useCallback(async (week, day, reason = null) => {
    const key = `${currentUser}-${week}-${day}`;
    if (completedWorkouts[key]) {
      toast?.error?.('Unmark complete before logging a skip.');
      return false;
    }

    const previous = missedWorkouts[key];
    setMissedWorkouts((prev) => ({ ...prev, [key]: { reason: reason || null } }));

    if (!gymId) return true;

    const enqueue = () => enqueueWrite({
      type: WRITE_TYPES.LOG_MISSED,
      payload: { userId: currentUser, gymId, week, day, reason },
    });

    if (!isBrowserOnline()) {
      persistOrQueue({ enqueue, toast });
      toast?.success?.(reason
        ? `Logged ${day} as skipped (${reason}).`
        : `Logged ${day} as skipped.`);
      return true;
    }

    let failure = null;
    let outcome = queueBehindPending({
      type: WRITE_TYPES.LOG_MISSED,
      payload: { userId: currentUser, gymId, week, day },
      enqueue,
    }) ? 'queue' : null;
    if (!outcome) {
      try {
        const result = await db.logMissedDay(currentUser, gymId, week, day, reason);
        outcome = persistOrQueue({ result, enqueue, toast });
      } catch (error) {
        failure = error;
        outcome = persistOrQueue({ error, enqueue, toast });
      }
    }
    if (outcome !== 'ack' && outcome !== 'queue') {
      setMissedWorkouts((prev) => {
        const next = { ...prev };
        if (previous === undefined) delete next[key];
        else next[key] = previous;
        return next;
      });
      await failWrite('logMissedDay', failure, 'Could not log that skip. Try again.', { week, day, reason });
      return false;
    }

    toast?.success?.(reason
      ? `Logged ${day} as skipped (${reason}).`
      : `Logged ${day} as skipped.`);
    return true;
  }, [currentUser, gymId, completedWorkouts, missedWorkouts, toast, failWrite]);

  const clearWorkoutMissed = useCallback(async (week, day) => {
    const key = `${currentUser}-${week}-${day}`;
    const previous = missedWorkouts[key];
    if (!previous) return true;

    setMissedWorkouts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    if (!gymId) return true;

    const enqueue = () => enqueueWrite({
      type: WRITE_TYPES.CLEAR_MISSED,
      payload: { userId: currentUser, gymId, week, day },
    });

    if (!isBrowserOnline()) {
      persistOrQueue({ enqueue, toast });
      toast?.success?.(`Cleared skip for ${day}.`);
      return true;
    }

    let failure = null;
    let outcome = queueBehindPending({
      type: WRITE_TYPES.CLEAR_MISSED,
      payload: { userId: currentUser, gymId, week, day },
      enqueue,
    }) ? 'queue' : null;
    if (!outcome) {
      try {
        const ok = await db.clearMissedDay(currentUser, gymId, week, day);
        outcome = persistOrQueue({ result: ok === false ? null : { ok: true }, enqueue, toast });
      } catch (error) {
        failure = error;
        outcome = persistOrQueue({ error, enqueue, toast });
      }
    }
    if (outcome !== 'ack' && outcome !== 'queue') {
      setMissedWorkouts((prev) => ({ ...prev, [key]: previous }));
      await failWrite('clearMissedDay', failure, 'Could not undo that skip. Try again.', { week, day });
      return false;
    }
    toast?.success?.(`Cleared skip for ${day}.`);
    return true;
  }, [currentUser, gymId, missedWorkouts, toast, failWrite]);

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
