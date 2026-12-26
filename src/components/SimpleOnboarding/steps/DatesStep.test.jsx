import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import DatesStep from './DatesStep';

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

// The start date is a calendar date. Read as UTC it showed the day before west of Greenwich, and in
// the evening "today" was already tomorrow.
it('names the picked day and offers the local today in a US time zone', () => {
  vi.stubEnv('TZ', 'America/Denver');
  vi.useFakeTimers({ now: new Date('2027-01-05T03:00:00Z') });
  const html = renderToStaticMarkup(
    <DatesStep onboarding={{ programStartDate: '2027-01-04', setProgramStartDate() {}, displayName: '', fitnessGoals: [], workoutDays: [], workoutDuration: '', equipment: [] }} />,
  );
  expect(html).toContain('Monday, January 4, 2027');
  expect(html).toContain('min="2027-01-04"');
});
