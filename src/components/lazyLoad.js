// What to do when a lazily loaded part of the app does not arrive. Plain decisions, no React.

/** The browsers' words for an import() that failed to fetch or parse (Chrome, Firefox, Safari, Vite). */
const LOAD_ERROR = /dynamically imported module|module script failed|unable to preload/i;

export const isLoadError = (error) => LOAD_ERROR.test(String(error?.message));

/** The built file named in the message (Safari names none). Only this site's own files count. */
export function chunkUrl(error, origin) {
  const url = String(error?.message).match(/https?:\/\/[^\s'"]+?\.jsx?(?:\?[^\s'"]*)?(?=$|[\s'"])/)?.[0];
  return url?.startsWith(`${origin}/assets/`) ? url : null;
}

/** Some browsers remember a failed import for the life of the page; a new address is fetched again. */
export function retryUrl(url, attempt) {
  const next = new URL(url);
  next.searchParams.set('retry', String(attempt));
  return next.href;
}

/** 'present', 'gone' (an update removed it), 'offline', or 'unknown' when the file has no name. */
export async function probeChunk(url, { fetcher = fetch, online = navigator.onLine } = {}) {
  if (online === false) return 'offline';
  if (!url) return 'unknown';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8000);
  try {
    const response = await fetcher(url, { cache: 'no-store', signal: abort.signal });
    if (response.status >= 500) return 'offline';
    // The host answers a missing file with the app page and status 200.
    const script = (response.headers.get('content-type') || '').includes('javascript');
    return response.ok && script ? 'present' : 'gone';
  } catch {
    return 'offline';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The words and the choices for a part that could not be shown.
 *   chunk    what probeChunk found, or 'broken' when it loaded and then threw
 *   retries  how often "Try again" has been pressed
 */
export function loadFailure({ chunk, retries }) {
  if (chunk === 'broken') return { text: 'Something went wrong here.', retry: true, reload: true };
  if (chunk === 'gone') {
    return { text: 'SwolTracker has been updated. Reload the app to open this.', retry: false, reload: true };
  }
  if (chunk !== 'offline' && retries > 0) {
    return { text: 'This still does not load. Reload the app to open it.', retry: true, reload: true };
  }
  return { text: 'This did not load. Check your connection.', retry: true, reload: false };
}
