// What to do when a lazily loaded part of the app does not arrive. Plain decisions, no React.
import { logError, ErrorCategory, ErrorSeverity } from '../lib/errorService';

/** The browsers' words for an import() that failed to fetch or parse (Chrome, Firefox, Safari, Vite). */
const LOAD_ERROR = /dynamically imported module|module script failed|unable to preload|not a valid javascript mime type/i;

export const isLoadError = (error) => LOAD_ERROR.test(String(error?.message));

/** The built file named in the message (Safari names none). Only this site's own files count. */
export function chunkUrl(error, origin) {
  const url = String(error?.message).match(/https?:\/\/[^\s'"]+?\.jsx?(?:\?[^\s'"]*)?(?=$|[\s'"])/)?.[0];
  return url?.startsWith(`${origin}/assets/`) ? url : null;
}

/**
 * The module that was asked for, when the message names it. Only the "dynamically imported module"
 * wording does: Safari's names whichever file answered wrongly, which may be one the part depends on.
 */
export const requestedUrl = (error, origin) =>
  (/dynamically imported module/i.test(String(error?.message)) ? chunkUrl(error, origin) : null);

/** Some browsers remember a failed import for the life of the page; a new address is fetched again. */
export function retryUrl(url, attempt) {
  const next = new URL(url);
  next.searchParams.set('retry', String(attempt));
  return next.href;
}

/** The built script this page was started with, as index.html writes it. */
const startedWith = () =>
  globalThis.document?.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute('src') ?? null;

/**
 * 'present', 'gone' (an update removed it), 'offline', or 'unknown'. Safari does not name a file that
 * answered 404. Then the app page tells: if it starts another script now, there has been an update.
 */
export async function probeChunk(url, { fetcher = fetch, online = navigator.onLine, entry = startedWith() } = {}) {
  if (online === false) return 'offline';
  if (!url && !entry) return 'unknown';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8000);
  try {
    const response = await fetcher(url ?? '/index.html', { cache: 'no-store', signal: abort.signal });
    if (response.status >= 500) return 'offline';
    if (!url) {
      const page = response.ok ? await response.text() : '';
      // Only a page that starts the app counts; a Wi-Fi sign-in page says nothing about an update.
      return /src="\/assets\/[^"]+\.js"/.test(page) && !page.includes(`"${entry}"`) ? 'gone' : 'unknown';
    }
    // A missing file answers 404 (vercel.json). A host that answers the app page instead is caught by type.
    const script = (response.headers.get('content-type') || '').includes('javascript');
    return response.ok && script ? 'present' : 'gone';
  } catch {
    return 'offline';
  } finally {
    clearTimeout(timer);
  }
}

/** 'broken' for a part that arrived and then threw, otherwise what probeChunk finds. */
export async function diagnose(error, origin, options) {
  return isLoadError(error) ? probeChunk(chunkUrl(error, origin), options) : 'broken';
}

/** A request that did not get through, in the words of the browsers and of fetchOk. */
const NETWORK_ERROR = /failed to fetch|load failed|networkerror|network connection was lost|^5\d\d for /i;

/** A weak signal or an update, not a bug in the app. */
export const isExpectedFailure = (error) =>
  isLoadError(error) || error?.name === 'AbortError' || NETWORK_ERROR.test(String(error?.message));

/**
 * Notes a failure. A bug is saved to the error log; an expected one only reaches the console.
 * Returns whether it was a bug. Only the path of the page is kept: a query or hash can carry tokens.
 */
export function reportFailure(error, {
  db, component, operation, message, severity = ErrorSeverity.ERROR, context = {}, path = globalThis.location?.pathname,
}) {
  if (isExpectedFailure(error)) {
    console.warn(`${message}: not loaded`, error?.message);
    return false;
  }
  logError(db, {
    category: ErrorCategory.UNKNOWN, severity, component, operation, message, originalError: error,
    context: { ...context, url: path },
  });
  return true;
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
