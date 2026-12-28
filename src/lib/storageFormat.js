// The version of what the app keeps on the device and how it writes it (the write queues in
// localStorage). The service worker reloads every window that is behind it, once.
//
// Raise it, here and in public/sw.js, only when a tab still running the previous version beside a
// new one could lose or reorder a write. Not for anything a lifter only sees: a reload throws away
// whatever is half typed and any running timer.
export const STORAGE_FORMAT = 2;

/** Answers the service worker's question. A page that cannot is one from before this, and is reloaded. */
export function answerStorageFormat(serviceWorker, format = STORAGE_FORMAT) {
  serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'swoltracker:storage-format?') event.ports[0]?.postMessage(format);
  });
  serviceWorker.startMessages?.();
}
