import { isValidTimeZone } from '../utils/date';

/**
 * Which time zone the profile should carry. Nothing in the web app wrote `profiles.timezone`, so
 * every agent fell back to a default clock. The browser knows the real zone: write it when the
 * profile has none, or only a guess ('assumed', or a zone with no source). A zone the person chose
 * ('user') is never replaced.
 *
 * The database rejects anything its validate_profile_timezone trigger dislikes ('UTC', or an
 * Area/City name that exists, never posix/, right/ or SystemV/), so a zone that would be refused is
 * not sent.
 */

/** The browser's IANA zone, or null when it cannot say. */
export function readBrowserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** Same shape the database accepts: 'UTC' or an Area/City name, no posix/, right/ or SystemV/ prefix. */
export function isStorableTimeZone(zone) {
  return typeof zone === 'string'
    && isValidTimeZone(zone)
    && (zone === 'UTC' || zone.includes('/'))
    && !/^(posix|right|SystemV)\//.test(zone);
}

/**
 * @param {{ timezone?: string|null, timezone_source?: string|null } | null | undefined} profile
 * @param {string|null} browserZone
 * @returns {{ timezone: string, timezone_source: 'browser' } | null} the update to write, or null for none
 */
export function timeZoneUpdateFor(profile, browserZone) {
  if (!profile || !isStorableTimeZone(browserZone)) return null;
  const source = profile.timezone_source ?? null;
  if (source === 'user') return null;
  const hasGuessOnly = !profile.timezone || source === null || source === 'assumed';
  if (!hasGuessOnly) return null; // 'browser' already: the next device can say otherwise, but this is settled
  return { timezone: browserZone, timezone_source: 'browser' };
}
