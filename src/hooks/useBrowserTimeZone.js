import { useEffect } from 'react';
import { db } from '../lib/supabase';
import { logError, ErrorCategory, ErrorSeverity } from '../lib/errorService';
import { readBrowserTimeZone, timeZoneUpdateFor } from '../lib/profileTimezone';

/**
 * Once per signed-in session, record the browser's time zone on the profile when it has none or only
 * a guess (see lib/profileTimezone.js). It changes nothing on screen: the week clock keeps using what
 * the app loaded. A failure is logged and never shown; the next sign-in tries again.
 * @param {{ userId: string|null|undefined, profile: object|null|undefined }} args
 */
export function useBrowserTimeZone({ userId, profile }) {
  const timezone = profile?.timezone ?? null;
  const source = profile?.timezone_source ?? null;
  const loaded = Boolean(profile);

  useEffect(() => {
    if (!userId || !loaded) return;
    const update = timeZoneUpdateFor({ timezone, timezone_source: source }, readBrowserTimeZone());
    if (!update) return;
    (async () => {
      try {
        const { error } = await db.setBrowserTimeZone(userId, update.timezone);
        if (error) throw error;
      } catch (error) {
        await logError(db, {
          category: ErrorCategory.DATABASE,
          message: 'Could not save the browser time zone',
          severity: ErrorSeverity.WARNING,
          userId,
          component: 'useBrowserTimeZone.js',
          operation: 'setBrowserTimeZone',
          originalError: error,
        });
      }
    })();
  }, [userId, loaded, timezone, source]);
}
