/**
 * Who needs a first program, and how the app waits for one an agent is writing. Pure: no React, no
 * database. The screen and the hook read these answers and do not decide anything themselves.
 */

export const FIRST_PROGRAM_NEED = Object.freeze({ YES: 'yes', NO: 'no', UNKNOWN: 'unknown' });

/** How often the waiting screen looks for the program an agent is writing. */
export const PROGRAM_WATCH_INTERVAL_MS = 20000;

/** The first program is 4 weeks: long enough to be a program, short enough to write in one sitting. */
const FIRST_PROGRAM_WEEKS = 4;

/**
 * Whether a signed-in person needs a first program. Yes only when they are onboarded, own their gym,
 * the gym has no program week at all, and they have not dismissed the prompt on this device. A group
 * member counts as having a program (the leader's) and never sees a builder.
 *
 * `groupRoleKnown` is true only when the group role was actually read. A failed read looks like
 * "not in a group", and a member would be offered a program for a gym they do not follow, so that
 * answers 'unknown' ahead of anything else.
 *
 * `hasProgramWeeks` is true, false, or null when the read failed. A failed read answers 'unknown':
 * showing nothing is the safe side of a prompt, and a wrong 'yes' would offer a second program to
 * someone who has one.
 * @param {{ onboarded: boolean, ownsGym: boolean, groupRole: string, groupRoleKnown: boolean, hasProgramWeeks: boolean|null|undefined, dismissed: boolean }} facts
 * @returns {'yes'|'no'|'unknown'}
 */
export function resolveFirstProgramNeed({ onboarded, ownsGym, groupRole, groupRoleKnown, hasProgramWeeks, dismissed }) {
  if (!onboarded || !ownsGym) return FIRST_PROGRAM_NEED.NO;
  if (groupRoleKnown !== true) return FIRST_PROGRAM_NEED.UNKNOWN;
  if (groupRole === 'member') return FIRST_PROGRAM_NEED.NO;
  if (hasProgramWeeks === true) return FIRST_PROGRAM_NEED.NO;
  if (hasProgramWeeks !== false) return FIRST_PROGRAM_NEED.UNKNOWN;
  return dismissed ? FIRST_PROGRAM_NEED.NO : FIRST_PROGRAM_NEED.YES;
}

// ---------------------------------------------------------------------------------------------
// The dismissal: a prompt, not a wall. Remembered on this device only, so a new device asks again.
// ---------------------------------------------------------------------------------------------

export const dismissalKey = (userId) => `swoltracker-first-program-dismissed:${userId}`;

/** Storage can be missing or blocked (private mode); then the prompt simply is not remembered. */
export function readDismissal(storage, userId) {
  if (!storage || !userId) return false;
  try {
    return storage.getItem(dismissalKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function writeDismissal(storage, userId) {
  if (!storage || !userId) return;
  try {
    storage.setItem(dismissalKey(userId), '1');
  } catch {
    // Not remembered: the lifter is asked again next time, which is harmless.
  }
}

// ---------------------------------------------------------------------------------------------
// What the screen offers
// ---------------------------------------------------------------------------------------------

/**
 * The builder's entry for a first program: a whole 4-week program at the current week (the builder
 * then offers this week or next by its own rule), marked so it uses first-program wording.
 */
export const firstProgramEntry = (actualCurrentWeek) => ({
  startWeek: actualCurrentWeek,
  weekCount: FIRST_PROGRAM_WEEKS,
  firstProgram: true,
});

/**
 * The two primary choices in the order to show them. Someone who just finished the agent onboarding
 * has an agent that is probably writing the program already, so waiting for it comes first.
 * @param {'agent'|'manual'|null} source how they finished onboarding
 */
export const firstProgramChoices = (source) => (source === 'agent' ? ['agent', 'write'] : ['write', 'agent']);

/**
 * How a person just finished onboarding, kept by the app across the reload that follows. Tied to the
 * user id so someone else signing in on the same tab starts clean. Anything but 'agent' or 'manual'
 * (a click event, undefined) is not a way of finishing.
 * @returns {{ userId: string, via: 'agent'|'manual' } | null}
 */
export function rememberOnboardedVia(userId, via) {
  return userId && (via === 'agent' || via === 'manual') ? { userId, via } : null;
}

/** @returns {'agent'|'manual'|null} */
export function onboardedViaFor(remembered, userId) {
  return remembered && userId && remembered.userId === userId ? remembered.via : null;
}

// ---------------------------------------------------------------------------------------------
// Waiting for an agent
// ---------------------------------------------------------------------------------------------

/**
 * Look for a program at once, when the tab becomes visible, when the window gets focus, and every
 * `intervalMs` while it runs. The interval beat (and the first look) is skipped while the tab is
 * hidden: coming back to it triggers a look, so a tab left open in the background reads nothing. A program that appears is reported once and the watching stops.
 * Checks never overlap. A check that answers null or throws is "failed": it is shown, and the
 * watching goes on.
 * @param {object} args
 * @param {() => Promise<boolean|null>} args.check true when a program exists, false when not, null when unknown
 * @param {() => void} args.onFound
 * @param {(status: { checking: boolean, failed: boolean }) => void} [args.onStatus]
 * @param {number} [args.intervalMs]
 * @param {{ addEventListener: Function, removeEventListener: Function, visibilityState?: string }} [args.doc]
 * @param {{ addEventListener: Function, removeEventListener: Function }} [args.win]
 * @returns {{ stop: () => void, checkNow: () => Promise<void> }}
 */
export function watchForProgram({
  check,
  onFound,
  onStatus = () => {},
  intervalMs = PROGRAM_WATCH_INTERVAL_MS,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
}) {
  let stopped = false;
  let running = false;

  const run = async () => {
    if (stopped || running) return;
    running = true;
    onStatus({ checking: true, failed: false });
    let found = false;
    let failed;
    try {
      const answer = await check();
      found = answer === true;
      failed = answer === null || answer === undefined;
    } catch {
      failed = true;
    }
    running = false;
    if (stopped) return;
    onStatus({ checking: false, failed });
    if (found) {
      stopped = true;
      cleanup();
      onFound();
    }
  };

  const onVisibility = () => {
    if (doc?.visibilityState === 'visible') run();
  };
  const onFocus = () => { run(); };
  const onBeat = () => {
    if (doc?.visibilityState === 'hidden') return;
    run();
  };
  const timer = setInterval(onBeat, intervalMs);
  doc?.addEventListener('visibilitychange', onVisibility);
  win?.addEventListener('focus', onFocus);
  onBeat();

  function cleanup() {
    clearInterval(timer);
    doc?.removeEventListener('visibilitychange', onVisibility);
    win?.removeEventListener('focus', onFocus);
  }

  return {
    stop: () => {
      stopped = true;
      cleanup();
    },
    checkNow: run,
  };
}
