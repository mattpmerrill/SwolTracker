// The old tab's database: the shared fake, with each request marked as the old tab's.
import { db as shared } from '../../lib/supabase';

export const sender = { mark: () => {} };

export const db = new Proxy({}, {
  get: (_target, name) => (...args) => {
    sender.mark();
    return shared[name](...args);
  },
});
