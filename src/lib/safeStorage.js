/**
 * localStorage that never throws: a browser can refuse it (private mode), run out of room, or
 * withdraw it. Values are JSON. `storage` is a function, as even reading the global can throw.
 */
export function safeStorage(storage) {
  // Parsed once per stored string.
  const parsed = new Map();
  const attempt = (work, fallback) => {
    try {
      return work(storage());
    } catch {
      return fallback;
    }
  };

  return {
    /** The stored string: null when there is none, undefined when storage could not be read. */
    raw: (key) => attempt((store) => store.getItem(key), undefined),
    keys: (prefix) => attempt((store) => {
      const found = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key?.startsWith(prefix)) found.push(key);
      }
      return found;
    }, []),
    read: (key) => attempt((store) => {
      const raw = store.getItem(key);
      if (raw == null) return null;
      if (parsed.get(key)?.raw !== raw) parsed.set(key, { raw, value: JSON.parse(raw) });
      return parsed.get(key).value;
    }, null),
    put: (key, value) => attempt((store) => {
      store.setItem(key, JSON.stringify(value));
      return true;
    }, false),
    erase: (key) => attempt((store) => {
      store.removeItem(key);
      parsed.delete(key);
      return true;
    }, false),
  };
}
