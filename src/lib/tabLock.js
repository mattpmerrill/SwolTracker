/**
 * One tab at a time. `run(name, work)` runs `work` while holding the name and answers false, without
 * running it, when another tab holds it.
 *
 * Web Locks where the browser has them: exclusive, and released by the browser when a tab closes.
 * Without them (iOS before 15.4) a lease in localStorage stands in: written, waited on briefly and
 * read back, renewed before each send and expiring on its own. It is not atomic, so two tabs
 * pressed within the same few milliseconds could both send; and a closed tab's lease holds the lane
 * until it expires.
 */
const LEASE_PREFIX = 'swoltracker-lease:';
const LEASE_MS = 30000;
const SETTLE_MS = 50;

export function createTabLock({ locks, storage, now, tabId, setTimer }) {
  async function lease(name, work) {
    const key = LEASE_PREFIX + name;
    const read = () => {
      try {
        return JSON.parse(storage().getItem(key));
      } catch {
        return null;
      }
    };
    const claim = () => {
      try {
        storage().setItem(key, JSON.stringify({ owner: tabId, until: now() + LEASE_MS }));
        return true;
      } catch {
        return false;
      }
    };
    const held = read();
    if (held && held.owner !== tabId && held.until > now()) return false;
    // A browser that stores nothing has no queue to share between tabs either.
    if (!claim()) {
      await work(() => {});
      return true;
    }
    await new Promise((resolve) => { setTimer(resolve, SETTLE_MS); });
    if (read()?.owner !== tabId) return false;
    try {
      await work(claim);
    } finally {
      try {
        if (read()?.owner === tabId) storage().removeItem(key);
      } catch { /* it expires */ }
    }
    return true;
  }

  return {
    async run(name, work) {
      const api = locks();
      if (!api?.request) return lease(name, work);
      let asked = false;
      try {
        return await api.request(`swoltracker:${name}`, { ifAvailable: true }, async (lock) => {
          asked = true;
          if (!lock) return false;
          await work(() => {});
          return true;
        });
      } catch (error) {
        // A browser that offers the API and then refuses the call (a sandboxed page) still has to send.
        if (asked) throw error;
        return lease(name, work);
      }
    },
  };
}
