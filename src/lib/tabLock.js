/**
 * One tab at a time. `run(name, work)` runs `work` while holding the name and answers false, without
 * running it, when another tab holds it. `work` is handed `stillMine()`, to ask before each step.
 *
 * Web Locks where the browser has them: exclusive, and released by the browser when a tab closes. A
 * tab that only hangs keeps its lock, and it is not taken from it: nothing shows that its requests
 * are not still on their way.
 *
 * Without them (iOS before 15.4) a lease in localStorage stands in: written, waited on briefly and
 * read back, renewed before each send, released when the page is left. It is taken over once another
 * tab has watched it stay unchanged for LEASE_MS on its own monotonic timer (the device clock is not
 * read), and a tab that finds its lease taken stops. It is not atomic, so two tabs pressed within the
 * same few milliseconds could both send.
 */
const LEASE_PREFIX = 'swoltracker-lease:';
const LEASE_MS = 30000;
const SETTLE_MS = 50;

export function createTabLock({ locks, storage, tabId, setTimer, monotonic }) {
  // Another tab's lease, and when this tab first saw it in that state.
  const seen = new Map();
  const mine = new Set();
  let beat = 0;

  const read = (key) => {
    try {
      return storage().getItem(key);
    } catch {
      return null;
    }
  };
  const ownerOf = (raw) => {
    try {
      return JSON.parse(raw)?.owner ?? null;
    } catch {
      return null;
    }
  };
  const release = (key) => {
    mine.delete(key);
    try {
      if (ownerOf(read(key)) === tabId) storage().removeItem(key);
    } catch { /* another tab takes it over in time */ }
  };

  async function lease(name, work) {
    const key = LEASE_PREFIX + name;
    const claim = () => {
      try {
        beat += 1;
        storage().setItem(key, JSON.stringify({ owner: tabId, beat }));
        mine.add(key);
        return true;
      } catch {
        return false;
      }
    };
    const raw = read(key);
    const owner = ownerOf(raw);
    if (owner && owner !== tabId) {
      if (seen.get(key)?.raw !== raw) seen.set(key, { raw, at: monotonic() });
      if (monotonic() - seen.get(key).at < LEASE_MS) return false;
    }
    seen.delete(key);
    // A browser that stores nothing has no queue to share between tabs either.
    if (!claim()) {
      await work(() => true);
      return true;
    }
    await new Promise((resolve) => { setTimer(resolve, SETTLE_MS); });
    if (ownerOf(read(key)) !== tabId) return false;
    try {
      await work(() => {
        const holder = ownerOf(read(key));
        if (holder && holder !== tabId) return false;
        claim();
        return true;
      });
    } finally {
      release(key);
    }
    return true;
  }

  return {
    /** The page is being left: hand back what a lease would otherwise keep. */
    releaseAll() {
      [...mine].forEach(release);
    },
    async run(name, work) {
      const api = locks();
      if (!api?.request) return lease(name, work);
      let asked = false;
      try {
        return await api.request(`swoltracker:${name}`, { ifAvailable: true }, async (lock) => {
          asked = true;
          if (!lock) return false;
          await work(() => true);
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
