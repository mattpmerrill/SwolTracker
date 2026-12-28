import { db } from './supabase';
import { OP } from './dayLanes';

/**
 * Sends one lane operation. Every one is an upsert or a delete by key, so sending it again after an
 * unknown outcome is safe. The repository throws a RepositoryWriteError on failure and the lane
 * decides from its kind what happens next; a falsy return only happens when there is no Supabase
 * client.
 */
export async function executeQueuedWrite(op, { signal } = {}) {
  const day = [op.userId, op.gymId, op.week, op.day];
  const options = { signal };

  if (op.kind === OP.SET) {
    return db.logSet(...day, op.exerciseIndex, op.setIndex, op.exerciseName, op.entry, options);
  }
  if (op.kind === OP.FINISH) {
    return db.markWorkoutComplete(...day, op.completionType, op.loggedSets, op.plannedSets, options);
  }
  if (op.kind === OP.REOPEN) return db.unmarkWorkoutComplete(...day, options);
  if (op.kind === OP.SKIP) return db.logMissedDay(...day, op.reason, options);
  if (op.kind === OP.UNSKIP) return db.clearMissedDay(...day, options);
  return null;
}
