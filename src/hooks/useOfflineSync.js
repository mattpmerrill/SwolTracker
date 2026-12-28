import { useCallback, useEffect, useRef, useState } from 'react';
import {
  flushQueue,
  isBrowserOnline,
  loadQueue,
  nextFlushDelayMs,
  queueLength,
  reconcileQueueAfterFlush,
  saveQueue,
  subscribeFlushRequests,
  subscribeQueue,
} from '../lib/offlineQueue';
import { executeQueuedWrite } from '../lib/offlineWrites';

function isTabHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Keeps the offline queue draining. Besides the mount / 'online' / tab-visible triggers it retries
 * on a backoff timer while the browser says it is online: a flaky connection queues writes without
 * ever firing an 'online' event. `blocked: 'auth'` means the session is gone; the timer stays off
 * then because every attempt would call refreshSession again.
 * `onRefused` is told each write the server turned down for good.
 */
export function useOfflineSync({ toast, onRefused } = {}) {
  const [pending, setPending] = useState(() => queueLength());
  const [online, setOnline] = useState(() => isBrowserOnline());
  const [blocked, setBlocked] = useState(null);
  const toastRef = useRef(toast);
  const onRefusedRef = useRef(onRefused);
  const flushing = useRef(false);
  const rerunRequested = useRef(false);
  const retryTimer = useRef(null);
  const retryAttempt = useRef(0);
  const authBlocked = useRef(false);
  const mounted = useRef(true);
  const flushRef = useRef(null);

  useEffect(() => {
    toastRef.current = toast;
    onRefusedRef.current = onRefused;
  }, [toast, onRefused]);

  const clearRetry = useCallback(() => {
    if (retryTimer.current !== null) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, []);

  // At most one timer. Offline and hidden-tab cases are left to the 'online' and visibilitychange
  // listeners, which flush as soon as they fire.
  const scheduleRetry = useCallback(() => {
    clearRetry();
    if (!mounted.current) return;
    if (queueLength() === 0) {
      retryAttempt.current = 0;
      return;
    }
    if (authBlocked.current || !isBrowserOnline() || isTabHidden()) return;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      flushRef.current?.();
    }, nextFlushDelayMs(retryAttempt.current));
    retryAttempt.current += 1;
  }, [clearRetry]);

  const flushOnce = useCallback(async () => {
    const { flushed, failed, blockedBy } = await flushQueue(loadQueue(), {
      execute: executeQueuedWrite,
      isOnline: isBrowserOnline,
    });
    // Reconcile against what is stored now, not the snapshot: writes enqueued while the requests
    // above were in flight must survive.
    let stored = loadQueue();
    if (flushed.length > 0 || failed.length > 0) {
      stored = saveQueue(reconcileQueueAfterFlush(stored, { flushed, failed }));
    }
    setPending(stored.length);

    authBlocked.current = blockedBy === 'auth';
    setBlocked(authBlocked.current ? 'auth' : null);
    if (flushed.length > 0 || stored.length === 0) retryAttempt.current = 0;

    if (flushed.length > 0 && stored.length === 0) {
      toastRef.current?.success?.('Synced your gym sets.');
    }
    if (failed.length > 0) {
      failed.forEach((write) => onRefusedRef.current?.(write));
      toastRef.current?.warning?.('Some sets could not sync. Check them when you have signal.');
    }
  }, []);

  const flush = useCallback(async () => {
    if (flushing.current) {
      // Many requests during one flush collapse into a single follow-up pass.
      rerunRequested.current = true;
      return;
    }
    if (!isBrowserOnline()) {
      setPending(queueLength());
      return;
    }
    flushing.current = true;
    clearRetry();
    try {
      do {
        rerunRequested.current = false;
        await flushOnce();
      } while (rerunRequested.current && mounted.current);
    } finally {
      flushing.current = false;
      scheduleRetry();
    }
  }, [clearRetry, flushOnce, scheduleRetry]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  useEffect(() => subscribeQueue((count) => {
    setPending(count);
    if (flushing.current) return;
    // A write queued after a network failure starts the retry clock; an existing clock keeps
    // its place in the backoff.
    if (count === 0 || retryTimer.current === null) scheduleRetry();
  }), [scheduleRetry]);

  useEffect(() => subscribeFlushRequests(() => { flush(); }), [flush]);

  useEffect(() => {
    mounted.current = true;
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
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flush, clearRetry]);

  return { pending, online, blocked, flush };
}
