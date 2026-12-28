/**
 * The rules of the write lanes (ADR-011). Every press that changes a day is an operation in that
 * day's lane, sent in the order pressed and removed only once the server has answered. What the
 * lifter sees is the server's data with the waiting operations applied on top, so a refused write
 * needs no undo: it leaves the lane and the screen follows. Pure: no React, storage or network.
 */
import { buildMissingWorkoutSetLogs, getExerciseLogKey } from '../utils/workout';
import { WRITE_ERROR_KIND, classifyWriteError } from './writeErrors';

export const OP = {
  SET: 'set',
  FINISH: 'finish',
  REOPEN: 'reopen',
  SKIP: 'skip',
  UNSKIP: 'unskip',
};

export const laneOf = ({ userId, gymId, week, day }) => `${userId}:${gymId}:${week}:${day}`;

const slotOf = ({ exerciseIndex, setIndex }) => `${exerciseIndex}:${setIndex}`;
const dayKeyOf = ({ userId, week, day }) => `${userId}-${week}-${day}`;
const setKeyOf = (op) => getExerciseLogKey(op.userId, op.week, op.day, op.exerciseIndex, op.setIndex);

/** What one operation changes, for counting and for telling the lifter. */
export const writeKey = (op) => (op.kind === OP.SET ? `${laneOf(op)}:${slotOf(op)}` : `${laneOf(op)}:${op.kind}`);

/** The server rows `base` with these operations applied, in order. */
export function project(base, ops) {
  if (ops.length === 0) return base;
  const exerciseLog = { ...base.exerciseLog };
  const completedWorkouts = { ...base.completedWorkouts };
  const missedWorkouts = { ...base.missedWorkouts };
  for (const op of ops) {
    if (op.kind === OP.SET) exerciseLog[setKeyOf(op)] = op.entry;
    else if (op.kind === OP.FINISH) {
      completedWorkouts[dayKeyOf(op)] = { type: op.completionType, loggedSets: op.loggedSets, plannedSets: op.plannedSets };
    } else if (op.kind === OP.REOPEN) delete completedWorkouts[dayKeyOf(op)];
    else if (op.kind === OP.SKIP) missedWorkouts[dayKeyOf(op)] = { reason: op.reason || null };
    else delete missedWorkouts[dayKeyOf(op)];
  }
  return { exerciseLog, completedWorkouts, missedWorkouts };
}

/**
 * The operations a press of Finish adds. The sets it fills go first, each a write of its own, then
 * the skip it clears, then the finish. The finish records which planned sets it counted as done
 * (`slots`), every one of them on the server or ahead of it in this lane, so `rebase` can take back
 * a claim the server refuses.
 */
export function planFinish({ plan, view, fill, target, group }) {
  const { userId, week, day } = target;
  const missing = buildMissingWorkoutSetLogs(plan, view.exerciseLog, userId, week, day);
  const slots = {};
  plan?.exercises?.forEach((exercise, exerciseIndex) => {
    for (let setIndex = 0; setIndex < exercise.sets; setIndex += 1) {
      const logged = view.exerciseLog[getExerciseLogKey(userId, week, day, exerciseIndex, setIndex)]?.completed;
      slots[`${exerciseIndex}:${setIndex}`] = Boolean(logged) || fill;
    }
  });
  const plannedSets = Object.keys(slots).length;
  const completionType = !fill && missing.length > 0 ? 'partial' : 'full';

  const ops = fill
    ? missing.map(({ exerciseIndex, setIndex, exerciseName, logData }) => ({
      ...target, kind: OP.SET, exerciseIndex, setIndex, exerciseName, entry: logData, was: false, fill: true, group,
    }))
    : [];
  if (view.missedWorkouts[dayKeyOf(target)]) ops.push({ ...target, kind: OP.UNSKIP, group });
  ops.push({
    ...target, kind: OP.FINISH, completionType, loggedSets: plannedSets - missing.length, plannedSets, slots, group,
  });
  return ops;
}

/**
 * The server refused `refused`, so the operations behind it in the lane (`after`, in order) must
 * stop relying on it. Returns the ones to rewrite and the ones that must not be sent at all.
 */
export function rebase(refused, after) {
  const updates = new Map();
  const drops = [];
  const dropFinish = (finish) => {
    // The skip it was going to clear goes with it.
    drops.push(finish, ...after.filter((op) => op.kind === OP.UNSKIP && finish.group && op.group === finish.group));
  };

  if (refused.kind === OP.UNSKIP && refused.group) {
    after.filter((op) => op.kind === OP.FINISH && op.group === refused.group).forEach(dropFinish);
  }
  if (refused.kind === OP.SET) {
    const slot = slotOf(refused);
    // null: tapped before its week had been read, so what the server holds there is not known.
    const was = refused.was === null ? null : Boolean(refused.was);
    for (const op of after) {
      if (op.kind === OP.SET && slotOf(op) === slot) {
        // A filled set must never land on one that turns out to be logged already.
        // Nor on one that might be.
        if (op.fill && was !== false) {
          drops.push(op);
          continue;
        }
        if (op.was !== was) updates.set(op.id, { ...op, was });
        break;
      }
      if (op.kind === OP.FINISH && slot in op.slots && was === null) dropFinish(op);
      else if (op.kind === OP.FINISH && slot in op.slots && op.slots[slot] !== was) {
        const loggedSets = op.loggedSets + (was ? 1 : -1);
        // A full workout with a set missing is not full, and a part workout with nothing is nothing.
        if (!was && (op.completionType === 'full' || loggedSets <= 0)) dropFinish(op);
        else updates.set(op.id, { ...op, slots: { ...op.slots, [slot]: was }, loggedSets });
      }
    }
  }
  return { updates: [...updates.values()].filter((op) => !drops.some((dropped) => dropped.id === op.id)), drops };
}

/** The sets at the head of a lane touch different rows, so they can be sent together. */
export function headBatch(ops, max = 8) {
  const batch = [];
  const slots = new Set();
  for (const op of ops) {
    if (batch.length >= max || op.kind !== OP.SET || slots.has(slotOf(op))) break;
    slots.add(slotOf(op));
    batch.push(op);
  }
  return batch.length ? batch : ops.slice(0, 1);
}

/**
 * What a failed send means. 'later': keep it, the answer may be different next time (no signal, no
 * reply, a server that is down or busy). 'auth': keep it until the lifter signs in. 'refused': the
 * server will not take this write, so it leaves the lane.
 */
export function sendFailure(error, online) {
  const { kind, status } = classifyWriteError(error);
  if (!online || kind === WRITE_ERROR_KIND.NETWORK) return 'later';
  if (kind === WRITE_ERROR_KIND.AUTH) return 'auth';
  if (status >= 500 || status === 408 || status === 429) return 'later';
  return 'refused';
}

export function isBrowserOnline(nav = typeof navigator === 'undefined' ? { onLine: true } : navigator) {
  return nav.onLine !== false;
}

// Quick at first for a blip, then a minute so a long outage does not drain the battery. Offline and
// hidden tabs are covered by the online and visibility events.
const RETRY_DELAYS_MS = [5000, 15000, 30000];

/** Delay before retry number `attempt` (0 = the first after a send that left writes waiting). */
export function nextFlushDelayMs(attempt) {
  const index = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  return RETRY_DELAYS_MS[index] ?? 60000;
}

/** How a refused write is logged and said. `waited` = it had been kept on the phone for later. */
export function describeRefusal(op, { dropped = [], waited = false } = {}) {
  const operation = {
    [OP.SET]: op.fill ? 'logSet.onComplete' : 'logSet',
    [OP.FINISH]: 'markWorkoutComplete',
    [OP.REOPEN]: 'unmarkWorkoutComplete',
    [OP.SKIP]: 'logMissedDay',
    [OP.UNSKIP]: op.group ? 'clearMissedDay.onComplete' : 'clearMissedDay',
  }[op.kind];

  const unfinished = op.kind === OP.SET && dropped.some((gone) => gone.kind === OP.FINISH);
  let message = 'Could not update workout completion. Try again.';
  if (waited) {
    message = unfinished
      ? 'Some sets could not sync, so the workout is not marked complete.'
      : `Some ${op.kind === OP.SET ? 'sets' : 'changes'} could not sync. Check them when you have signal.`;
  } else if (op.fill || unfinished) {
    message = 'Could not save some sets. Check them and try again.';
  } else if (op.kind === OP.SET) message = 'Could not save that set. Check your connection and try again.';
  else if (op.kind === OP.SKIP) message = 'Could not log that skip. Try again.';
  else if (op.kind === OP.UNSKIP && !op.group) message = 'Could not undo that skip. Try again.';

  return { operation, message };
}

const LEGACY_DAY = ['userId', 'gymId', 'week', 'day'];

// `as`: a filled set that outlived its finish keeps the name it had inside it.
const legacyId = (entry) => entry?.as ?? `legacy:${entry?.key}:${entry?.token ?? entry?.createdAt}`;

/**
 * The queue the live version keeps (`[{ type, payload, key, createdAt, token }]`, one entry per
 * key) as lane operations, read in place: it stays where the live version keeps it, so a tab of that
 * version still open goes on working with it. Ids come from the entry, so the same entry is the same
 * operation each time it is read, and an entry that tab has sent or replaced is simply gone.
 * Everything here goes before anything pressed in this version: `order` is below zero.
 */
export function fromLegacyQueue(entries) {
  const ops = [];
  // Each day's sets queued so far: a finish behind them counted them as done.
  const queuedSets = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const payload = entry?.payload;
    if (!payload || LEGACY_DAY.some((field) => payload[field] == null)) continue;
    const live = legacyId(entry);
    const at = Object.fromEntries(LEGACY_DAY.map((field) => [field, payload[field]]));
    const add = (op, id = live) => ops.push({ v: 2, ...at, ...op, id, live, deferred: true });
    const set = ({ exerciseIndex, setIndex, exerciseName }, data, extra) => ({
      kind: OP.SET, exerciseIndex, setIndex, exerciseName, entry: data, was: !data?.completed, ...extra,
    });

    const lane = laneOf(at);
    if (entry.type === 'logSet') {
      add(set(payload, payload.entry));
      queuedSets.set(lane, { ...queuedSets.get(lane), [slotOf(payload)]: Boolean(payload.entry?.completed) });
    } else if (entry.type === 'markComplete') {
      const slots = { ...queuedSets.get(lane) };
      for (const missing of payload.missingSetLogs ?? []) {
        slots[slotOf(missing)] = true;
        add(set(missing, missing.logData, { was: false, fill: true, group: live }), `${live}/${slotOf(missing)}`);
      }
      if (payload.clearMissed) add({ kind: OP.UNSKIP, group: live }, `${live}/unskip`);
      add({
        kind: OP.FINISH,
        completionType: payload.completionType ?? 'full',
        loggedSets: payload.loggedSets ?? null,
        plannedSets: payload.plannedSets ?? null,
        slots,
        group: live,
      });
    } else if (entry.type === 'unmarkComplete') add({ kind: OP.REOPEN });
    else if (entry.type === 'logMissed') add({ kind: OP.SKIP, reason: payload.reason ?? null });
    else if (entry.type === 'clearMissed') add({ kind: OP.UNSKIP });
  }
  return ops.map((op, i) => ({ ...op, order: i - ops.length }));
}

const LEGACY_KIND = { [OP.FINISH]: 'complete', [OP.REOPEN]: 'complete', [OP.SKIP]: 'missed', [OP.UNSKIP]: 'missed' };

/** The key the live version's queue holds a write of the same thing under. */
export function legacyKey(op) {
  const at = `${op.userId}:${op.gymId}:${op.week}:${op.day}`;
  return op.kind === OP.SET ? `logSet:${at}:${slotOf(op)}` : `${LEGACY_KIND[op.kind]}:${at}`;
}

/**
 * What a queued finish had filled, each as the live version keeps a set, for when the finish itself
 * goes. `filled` tells them from a set that version queued on its own.
 */
function filledSets(entry, entries) {
  const { userId, gymId, week, day, missingSetLogs = [] } = entry.payload;
  return missingSetLogs
    .map(({ exerciseIndex, setIndex, exerciseName, logData }) => {
      const set = { userId, gymId, week, day, exerciseIndex, setIndex, exerciseName, entry: logData };
      const as = `${legacyId(entry)}/${slotOf(set)}`;
      return { ...entry, type: 'logSet', key: legacyKey({ ...set, kind: OP.SET }), filled: true, as, payload: set };
    })
    // A set queued since under the same key is the newer word on it.
    .filter((set) => !entries.some((other) => other.key === set.key));
}

/**
 * That queue with one operation taken off it: exactly the entry it came from, or, for a set or skip
 * that a queued finish carries, just that part of the entry. With `keep`, a queued finish stays and
 * takes its corrected count. With `whole`, a finish takes its filled sets with it; `without` is the
 * one of them that was refused.
 */
export function settleLegacy(entries, op, { keep = false, whole = false, without } = {}) {
  return entries.flatMap((entry) => {
    const id = legacyId(entry);
    // A filled set whose finish has gone is an entry of its own.
    if (id === op.id && entry.filled) return [];
    if (id !== op.live) return [entry];
    const change = (payload) => [{ ...entry, payload: { ...entry.payload, ...payload } }];
    if (keep) return change({ completionType: op.completionType, loggedSets: op.loggedSets });
    if (op.fill) return change({ missingSetLogs: entry.payload.missingSetLogs.filter((set) => slotOf(set) !== slotOf(op)) });
    if (op.kind === OP.UNSKIP && op.group) return change({ clearMissed: false });
    if (op.kind !== OP.FINISH || whole) return [];
    return filledSets(entry, entries).filter((set) => !without || set.key !== legacyKey(without));
  });
}

/**
 * Which confirmed writes the server data on screen does not have yet. `since` is what had been
 * confirmed when the first load began. Set logs of older weeks are read later, and each such read
 * (`reads`: `{ from, to, mark }`) has its own; so have completions and skips read again (`days`).
 */
export function notYetRead(confirmed, since, reads = [], days = null) {
  return confirmed.filter((op) => {
    if (op.kind !== OP.SET) return !(days ?? since)?.has(op.id);
    const later = reads.find(({ from, to }) => op.week >= from && op.week <= to);
    return !(later ? later.mark : since)?.has(op.id);
  });
}
