import { useCallback, useEffect, useRef, useState } from 'react';
import { isBrowserOnline, nextFlushDelayMs } from '../lib/dayLanes';
import { getWriteLanes } from '../lib/writeLanes';

function isTabHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Keeps the write lanes draining. Besides the mount / 'online' / tab-visible triggers it retries on
 * a backoff timer while the browser says it is online: a flaky connection leaves writes waiting
 * without ever firing an 'online' event. `blocked: 'auth'` means the session is gone; the timer
 * stays off then because every attempt would call refreshSession again.
 *
 * `userId` is whose writes may be sent. `pending` counts what is held up, not what is on its way.
 */
export function useOfflineSync({ toast, userId, lanes = getWriteLanes() } = {}) {
  const [status, setStatus] = useState(() => lanes.status(userId));
  const [online, setOnline] = useState(() => isBrowserOnline());
  const toastRef = useRef(toast);
  const flushing = useRef(false);
  const retryTimer = useRef(null);
  const retryAttempt = useRef(0);
  const mounted = useRef(true);
  const flushRef = useRef(null);

  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  const refresh = useCallback(() => {
    const next = lanes.status(userId);
    setStatus((prev) => (Object.keys(next).every((key) => prev[key] === next[key]) ? prev : next));
    return next;
  }, [lanes, userId]);

  const clearRetry = useCallback(() => {
    if (retryTimer.current !== null) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, []);

  // At most one timer. Offline and hidden-tab cases are left to the 'online' and visibilitychange
  // listeners, which flush as soon as they fire.
  const scheduleRetry = useCallback(() => {
    const { total, blocked } = lanes.status(userId);
    if (total === 0) {
      retryAttempt.current = 0;
      clearRetry();
      return;
    }
    if (!mounted.current || blocked === 'auth') {
      clearRetry();
      return;
    }
    // An existing clock keeps its place in the backoff.
    if (retryTimer.current !== null || !isBrowserOnline() || isTabHidden()) return;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      flushRef.current?.();
    }, nextFlushDelayMs(retryAttempt.current));
    retryAttempt.current += 1;
  }, [lanes, userId, clearRetry]);

  const flush = useCallback(async () => {
    if (!isBrowserOnline()) {
      refresh();
      return;
    }
    flushing.current = true;
    clearRetry();
    try {
      await lanes.flush();
    } finally {
      flushing.current = false;
      refresh();
      scheduleRetry();
    }
  }, [lanes, clearRetry, refresh, scheduleRetry]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  useEffect(() => {
    mounted.current = true;
    lanes.setUser(userId);
    const unsubscribe = lanes.subscribe((event) => {
      if (event.type === 'synced') toastRef.current?.success?.('Synced your changes.');
      if (event.type === 'wiped' && event.lost) {
        toastRef.current?.warning?.('Changes waiting on this phone may have been lost. Check today’s sets.');
      }
      // Something got through, so the next wait starts short again.
      if (event.type === 'confirmed') retryAttempt.current = 0;
      refresh();
      if (!flushing.current) scheduleRetry();
    });
    const onOnline = () => {
      setOnline(true);
      flush();
    };
    const onOffline = () => {
      setOnline(false);
      clearRetry();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') flush();
      else clearRetry();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    flush();
    return () => {
      mounted.current = false;
      clearRetry();
      unsubscribe();
      if (userId !== undefined) lanes.setUser(null);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [lanes, userId, flush, clearRetry, refresh, scheduleRetry]);

  return { pending: status.waiting, setsOnly: status.setsOnly, unsaved: status.unsaved, blocked: status.blocked, busy: status.busy, online, flush };
}
