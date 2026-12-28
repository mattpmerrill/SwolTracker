/**
 * Reads the set logs of weeks that are not on screen yet: older than the window read at start, or all
 * of them after that read failed. A read in progress is never thrown away, a failed one is tried
 * again, and whoever asks while the week is missing is told what is really happening. No React.
 */
const READ_DEADLINE_MS = 20000;
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000];

/**
 * `loadedFrom`: weeks from this one on are held. `read(fromWeek, toWeek)` resolves rows, or null when
 * it could not look. `mark()` is taken as a read begins. `onLoaded(rows, fromWeek, toWeek, mark)`
 * hands over the weeks that read is the first to bring, with its mark, whichever read lands first.
 */
export function createWeekLoader({
  loadedFrom = 1,
  read,
  mark = () => undefined,
  onLoaded,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  let from = loadedFrom;
  // The earliest week anyone has asked for.
  let wanted = Infinity;
  const reading = new Set();
  let failures = 0;
  let retryTimer = null;
  let disposed = false;

  const missing = () => wanted < from;
  const covered = () => [...reading].some((request) => request.week <= wanted);

  function cancelRetry() {
    if (retryTimer !== null) clearTimer(retryTimer);
    retryTimer = null;
  }

  function start() {
    cancelRetry();
    const request = { week: wanted, mark: mark() };
    reading.add(request);
    const to = from - 1;
    // No answer in time counts as failed, but an answer that comes later is still taken.
    request.deadline = setTimer(() => fail(request), READ_DEADLINE_MS);
    new Promise((resolve) => { resolve(read(request.week, to)); })
      .catch(() => null)
      .then((rows) => {
        clearTimer(request.deadline);
        if (disposed) return;
        if (rows == null) {
          fail(request);
          return;
        }
        reading.delete(request);
        failures = 0;
        if (request.week >= from) return;
        const newest = from - 1;
        from = request.week;
        onLoaded(rows.filter((row) => row.week_number <= newest), from, newest, request.mark);
      });
  }

  function fail(request) {
    if (disposed || !reading.delete(request)) return;
    failures += 1;
    if (!missing() || covered() || retryTimer !== null) return;
    retryTimer = setTimer(() => {
      retryTimer = null;
      if (missing() && !covered()) start();
    }, RETRY_DELAYS_MS[failures - 1] ?? 60000);
  }

  /** True when the week is held; otherwise 'loading' or 'failed' (last try), with a read now under way. */
  function ensure(week) {
    if (week >= from) return true;
    wanted = Math.min(wanted, week);
    const state = failures > 0 ? 'failed' : 'loading';
    if (!covered()) start();
    return state;
  }

  return {
    ensure,
    /** `ensure` for a screen that holds weeks from `shownFrom`, which may be a render behind. */
    check(week, shownFrom) {
      if (week >= shownFrom) return true;
      const state = ensure(week);
      return state === true ? 'loading' : state;
    },
    /** The signal is back: do not wait out the backoff. */
    retry() {
      if (!disposed && missing() && !covered()) start();
    },
    dispose() {
      disposed = true;
      cancelRetry();
      reading.forEach((request) => clearTimer(request.deadline));
    },
  };
}
