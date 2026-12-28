// Copied from origin/main (afc9d40) src/lib/offlineWrites.js, with only the import paths changed. It is what an old tab
// still runs, and the baseline the walk compares against. Do not edit to make a test pass.
import { db } from './db.js';
import { WRITE_TYPES } from './offlineQueue.js';

/**
 * Replays one queued write. The repository throws a RepositoryWriteError on failure and flushQueue
 * decides from its kind whether the item stays queued; a falsy return only happens when there is
 * no Supabase client, and is treated as a hard failure.
 */
export async function executeQueuedWrite(item) {
  const { type, payload } = item;

  if (type === WRITE_TYPES.LOG_SET) {
    return db.logSet(
      payload.userId,
      payload.gymId,
      payload.week,
      payload.day,
      payload.exerciseIndex,
      payload.setIndex,
      payload.exerciseName,
      payload.entry,
    );
  }

  if (type === WRITE_TYPES.MARK_COMPLETE) {
    const missing = payload.missingSetLogs || [];
    for (const set of missing) {
      await db.logSet(
        payload.userId,
        payload.gymId,
        payload.week,
        payload.day,
        set.exerciseIndex,
        set.setIndex,
        set.exerciseName,
        set.logData,
      );
    }
    if (payload.clearMissed) {
      await db.clearMissedDay(
        payload.userId,
        payload.gymId,
        payload.week,
        payload.day,
      );
    }
    return db.markWorkoutComplete(
      payload.userId,
      payload.gymId,
      payload.week,
      payload.day,
      payload.completionType,
      payload.loggedSets,
      payload.plannedSets,
    );
  }

  if (type === WRITE_TYPES.UNMARK_COMPLETE) {
    const ok = await db.unmarkWorkoutComplete(
      payload.userId,
      payload.gymId,
      payload.week,
      payload.day,
    );
    return ok === false ? null : { ok: true };
  }

  if (type === WRITE_TYPES.LOG_MISSED) {
    return db.logMissedDay(
      payload.userId,
      payload.gymId,
      payload.week,
      payload.day,
      payload.reason,
    );
  }

  if (type === WRITE_TYPES.CLEAR_MISSED) {
    const ok = await db.clearMissedDay(
      payload.userId,
      payload.gymId,
      payload.week,
      payload.day,
    );
    return ok === false ? null : { ok: true };
  }

  return null;
}
