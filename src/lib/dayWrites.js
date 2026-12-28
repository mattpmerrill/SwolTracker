/**
 * Writes for one day reach the server in the order they were pressed. Without this, Edit pressed
 * while a finish is still saving can send the un-finish first, and the finish lands on top of it.
 *
 * Held here rather than in the hook so the offline sync can wait for it too.
 */
import {
  decideWriteOutcome,
  holdWrite,
  isBrowserOnline,
  loadQueue,
  releaseWrite,
  requestFlush,
} from './offlineQueue';

const tails = new Map();
const presses = new Map();
const noop = () => {};

/** True while a write for this day is being sent or waits its turn. */
export const isDaySaving = (day) => tails.has(day);

export const isAnyDaySaving = () => tails.size > 0;

export async function daysSettled() {
  while (tails.size > 0) await Promise.all(tails.values());
}

/** Runs `send` after the earlier writes for the day, or at once when there are none. */
export function runInTurn(day, send) {
  const before = tails.get(day);
  const run = before ? before.then(send) : send();
  // Never rejects: a failed write must not stop the ones behind it.
  const tail = run.then(noop, noop).then(() => {
    if (tails.get(day) === tail) tails.delete(day);
  });
  tails.set(day, tail);
  return run;
}

/** Counts a press of Finish or Edit; the answer says whether a later one has been made since. */
export function pressFor(day) {
  const mine = (presses.get(day) ?? 0) + 1;
  presses.set(day, mine);
  return () => presses.get(day) !== mine;
}

/**
 * A write pressed while an earlier one for the day is still saving. It goes into the offline queue at
 * once, so closing the app cannot lose it, and is sent from here when its turn comes.
 * Resolves 'ack', 'queue' (the sync will send it) or 'replaced' (a later press took its place in the
 * queue). Throws when the server refuses it, so the caller can roll back.
 */
export function sendInTurn(day, write, send) {
  const token = holdWrite(write);
  // Storage can refuse to keep it (full, or private browsing). It is then only held in memory.
  const stored = loadQueue().some((item) => item.token === token);
  return runInTurn(day, async () => {
    if (stored) {
      const place = loadQueue().findIndex((item) => item.token === token);
      if (place < 0) return 'replaced';
      // Something older is still waiting for signal: the sync sends everything in order.
      if (place > 0) {
        requestFlush();
        return 'queue';
      }
    }
    if (!isBrowserOnline()) return 'queue';
    try {
      await send();
    } catch (error) {
      if (decideWriteOutcome({ online: isBrowserOnline(), error }) === 'queue') return 'queue';
      releaseWrite(token);
      throw error;
    }
    releaseWrite(token);
    return 'ack';
  });
}
