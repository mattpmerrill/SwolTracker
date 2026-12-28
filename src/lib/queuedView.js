/**
 * What the screen shows while writes wait in the offline queue. After a reload the server's data does
 * not have them yet: a set logged offline would look open, and "fill the rest" would save the planned
 * weight over the real one.
 */
import { WRITE_TYPES } from './offlineQueue';
import { getExerciseLogKey } from '../utils/workout';

/** The entries one queued write puts on the screen: [part, key, value], undefined for "nothing there". */
function entriesOf({ type, payload }) {
  const { userId, week, day } = payload;
  const dayKey = `${userId}-${week}-${day}`;
  switch (type) {
    case WRITE_TYPES.LOG_SET:
      return [['exerciseLog', getExerciseLogKey(userId, week, day, payload.exerciseIndex, payload.setIndex), payload.entry]];
    case WRITE_TYPES.MARK_COMPLETE:
      return [
        ...(payload.missingSetLogs ?? []).map((set) => [
          'exerciseLog', getExerciseLogKey(userId, week, day, set.exerciseIndex, set.setIndex), set.logData,
        ]),
        ['completedWorkouts', dayKey, {
          type: payload.completionType, loggedSets: payload.loggedSets, plannedSets: payload.plannedSets,
        }],
        ...(payload.clearMissed ? [['missedWorkouts', dayKey, undefined]] : []),
      ];
    case WRITE_TYPES.UNMARK_COMPLETE:
      return [['completedWorkouts', dayKey, undefined]];
    case WRITE_TYPES.LOG_MISSED:
      return [['missedWorkouts', dayKey, { reason: payload.reason || null }]];
    case WRITE_TYPES.CLEAR_MISSED:
      return [['missedWorkouts', dayKey, undefined]];
    default:
      return [];
  }
}

function put(state, part, key, value) {
  const next = { ...state[part] };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return { ...state, [part]: next };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isSameWrite = (a, b) => a.key === b.key && a.token === b.token && a.createdAt === b.createdAt;

/**
 * Lays this user's queued writes over the server's data, in the order they will be sent. `laid`
 * remembers what each one covered, for `takeBack`.
 */
export function layQueuedOver(server, queue, { userId, gymId }) {
  let state = server;
  const laid = [];
  for (const write of queue) {
    if (write?.payload?.userId !== userId || write.payload.gymId !== gymId) continue;
    for (const [part, key, value] of entriesOf(write)) {
      laid.push({ write, part, key, value, covered: state[part][key] });
      state = put(state, part, key, value);
    }
  }
  return { state, laid };
}

/** Set logs read later (an older week) are what a write laid over that week covers. */
export function coverRead(laid, exerciseLog) {
  return laid.map((entry) => (
    entry.part === 'exerciseLog' && entry.covered === undefined && entry.key in exerciseLog
      ? { ...entry, covered: exerciseLog[entry.key] }
      : entry
  ));
}

/**
 * The server refused a write that was laid over its data: shows what it covered again, unless the
 * lifter has changed that since.
 */
export function takeBack(state, laid, write) {
  return laid.filter((entry) => isSameWrite(entry.write, write)).reduce((next, { part, key, value, covered }) => (
    same(next[part][key], value) ? put(next, part, key, covered) : next
  ), state);
}
