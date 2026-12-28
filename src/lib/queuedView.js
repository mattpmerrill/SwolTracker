/**
 * Sets logged on this phone that still wait in the offline queue. The server's data does not have them
 * after a reload, so they looked open and "fill the rest" saved the planned weight over the real one.
 *
 * Only logged sets are shown. A waiting un-log, finish or skip is not: if the server refused it, the
 * screen would have led the next finish to write over sets that are still saved.
 */
import { WRITE_TYPES } from './offlineQueue';
import { getExerciseLogKey } from '../utils/workout';

function waitingSets(queue, { userId, gymId }) {
  return queue.filter((write) => (
    write?.type === WRITE_TYPES.LOG_SET
    && write.payload?.entry?.completed
    && write.payload.userId === userId
    && write.payload.gymId === gymId
  )).map((write) => {
    const { week, day, exerciseIndex, setIndex, entry } = write.payload;
    return { write, key: getExerciseLogKey(userId, week, day, exerciseIndex, setIndex), entry };
  });
}

/** The server's set logs with the waiting sets on top. `laid` is for `takeBackSet`. */
export function showWaitingSets(exerciseLog, queue, owner) {
  const laid = waitingSets(queue, owner).map((set) => ({ ...set, covered: exerciseLog[set.key] }));
  return { laid, exerciseLog: { ...exerciseLog, ...Object.fromEntries(laid.map(({ key, entry }) => [key, entry])) } };
}

/** Set logs of an older week, read later, are what a set laid over that week covers. */
export function coverRead(laid, rows) {
  return laid.map((set) => ({ ...set, covered: set.covered ?? rows[set.key] }));
}

/**
 * The server refused a waiting set: what it covered shows again. Compared by identity, because every
 * press makes a new entry and logging the same weight again must keep its tick.
 */
export function takeBackSet(exerciseLog, laid, refused) {
  const set = laid.find(({ write }) => write.key === refused.key && write.token === refused.token);
  if (!set || exerciseLog[set.key] !== set.entry) return exerciseLog;
  const next = { ...exerciseLog };
  if (set.covered) next[set.key] = set.covered;
  else delete next[set.key];
  return next;
}

/**
 * The set logs a finish sends: the ones it fills in, and the day's sets that still wait, with their
 * real weight. A finish is then never saved without a set it counted.
 */
export function setLogsForFinish(filled, queue, { userId, gymId, week, day }) {
  const waiting = waitingSets(queue, { userId, gymId })
    .filter(({ write }) => write.payload.week === week && write.payload.day === day);
  const keys = new Set(waiting.map(({ key }) => key));
  return [
    ...filled.filter(({ key }) => !keys.has(key)),
    ...waiting.map(({ write: { payload }, key, entry }) => ({
      key,
      exerciseIndex: payload.exerciseIndex,
      setIndex: payload.setIndex,
      exerciseName: payload.exerciseName,
      logData: entry,
    })),
  ];
}
