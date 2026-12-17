import { afterEach, describe, expect, it, vi } from 'vitest';
import { isStorableTimeZone, readBrowserTimeZone, timeZoneUpdateFor } from './profileTimezone';

const DENVER = 'America/Denver';

describe('timeZoneUpdateFor', () => {
  it('writes the browser zone when the profile has none', () => {
    expect(timeZoneUpdateFor({ timezone: null, timezone_source: null }, DENVER)).toEqual({ timezone: DENVER, timezone_source: 'browser' });
    expect(timeZoneUpdateFor({}, DENVER)).toEqual({ timezone: DENVER, timezone_source: 'browser' });
  });

  it('replaces a guess: an assumed zone, or a zone with no source', () => {
    expect(timeZoneUpdateFor({ timezone: 'America/New_York', timezone_source: 'assumed' }, DENVER)).toEqual({ timezone: DENVER, timezone_source: 'browser' });
    expect(timeZoneUpdateFor({ timezone: 'America/New_York', timezone_source: null }, DENVER)).toEqual({ timezone: DENVER, timezone_source: 'browser' });
  });

  it('never replaces what the person chose', () => {
    expect(timeZoneUpdateFor({ timezone: 'Europe/Paris', timezone_source: 'user' }, DENVER)).toBeNull();
  });

  it('leaves a zone the browser already set', () => {
    expect(timeZoneUpdateFor({ timezone: 'America/New_York', timezone_source: 'browser' }, DENVER)).toBeNull();
  });

  it('sends nothing the database would refuse, or nothing at all', () => {
    expect(timeZoneUpdateFor({}, null)).toBeNull();
    expect(timeZoneUpdateFor({}, '')).toBeNull();
    expect(timeZoneUpdateFor({}, 'Mars/Olympus')).toBeNull();
    expect(timeZoneUpdateFor({}, 'EST')).toBeNull();
    expect(timeZoneUpdateFor({}, 'posix/America/Denver')).toBeNull();
    expect(timeZoneUpdateFor(null, DENVER)).toBeNull();
    expect(timeZoneUpdateFor({}, 'UTC')).toEqual({ timezone: 'UTC', timezone_source: 'browser' });
  });
});

describe('isStorableTimeZone', () => {
  it.each([['UTC', true], [DENVER, true], ['Asia/Kolkata', true], ['EST', false], ['Etc', false], [' America/Denver', false], [null, false], [5, false]])('%s -> %s', (zone, expected) => {
    expect(isStorableTimeZone(zone)).toBe(expected);
  });
});

describe('readBrowserTimeZone', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads the zone Intl reports', () => {
    expect(typeof readBrowserTimeZone()).toBe('string');
  });

  it('is null when Intl cannot say', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => { throw new Error('no Intl'); });
    expect(readBrowserTimeZone()).toBeNull();
  });
});
