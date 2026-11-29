import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeProgramWeek, weekDateRange } from './programWeekLabel';

// 2026-11-02 is a Monday, so program week 4 is Nov 23 - 29 and week 5 is Nov 30 - Dec 6.
const START = '2026-11-02';

const cycle = (id, name, startWeek, weekCount) => ({
  id, gymId: 'g1', name, goal: null, startWeek, weekCount,
  source: 'app', createdBy: null, createdAt: null, reviewedAt: null,
});

describe('describeProgramWeek', () => {
  const cycles = [cycle('a', 'Strength Block', 3, 4), cycle('b', 'Peak', 10, 2)];

  it('says "Week 2 of 4" and names the program inside a cycle', () => {
    const label = describeProgramWeek({ week: 4, cycles, programStartDate: START });
    expect(label.title).toBe('Week 2 of 4');
    expect(label.programName).toBe('Strength Block');
    expect(label.dateRange).toBe('Nov 23 \u2013 29');
    expect(label.position.status).toBe('active');
  });

  it('still says "Week 4 of 4" in the final week', () => {
    const label = describeProgramWeek({ week: 6, cycles, programStartDate: START });
    expect(label.title).toBe('Week 4 of 4');
    expect(label.position.status).toBe('final_week');
  });

  it('labels a week between two programs by its date range only', () => {
    const label = describeProgramWeek({ week: 8, cycles, programStartDate: START });
    expect(label.title).toBe(label.dateRange);
    expect(label.title).toBe('Dec 21 \u2013 27');
    expect(label.programName).toBeNull();
    expect(label.position.status).toBe('ended');
  });

  it('labels a week before the first program by its date range only', () => {
    const label = describeProgramWeek({ week: 1, cycles, programStartDate: START });
    expect(label.title).toBe('Nov 2 \u2013 8');
    expect(label.programName).toBeNull();
    expect(label.position.status).toBe('upcoming');
  });

  it('uses the date range when there are no cycles, or the list is missing', () => {
    expect(describeProgramWeek({ week: 4, cycles: [], programStartDate: START }).title).toBe('Nov 23 \u2013 29');
    const missing = describeProgramWeek({ week: 4, cycles: undefined, programStartDate: START });
    expect(missing.title).toBe('Nov 23 \u2013 29');
    expect(missing.position.status).toBe('none');
  });

  it('repeats the month only when the week crosses one', () => {
    expect(describeProgramWeek({ week: 5, cycles: [], programStartDate: START }).dateRange).toBe('Nov 30 \u2013 Dec 6');
  });

  it('never returns the running week number, even for a late week', () => {
    const late = [cycle('c', 'Long Block', 40, 12)];
    const label = describeProgramWeek({ week: 44, cycles: late, programStartDate: START });
    expect(label.title).toBe('Week 5 of 12');
    expect(JSON.stringify({ ...label, position: undefined })).not.toMatch(/44/);
    const outside = describeProgramWeek({ week: 44, cycles: [], programStartDate: START });
    expect(outside.title).not.toMatch(/Week/);
  });

  it('returns empty text, never NaN, for an unusable start date or week', () => {
    for (const programStartDate of ['not a date', null, undefined]) {
      const label = describeProgramWeek({ week: 3, cycles: [], programStartDate });
      expect(label.dateRange).toBe('');
      expect(label.title).toBe('');
    }
    expect(describeProgramWeek({ week: 0, cycles: [], programStartDate: START }).dateRange).toBe('');
  });
});

describe('weekDateRange', () => {
  it('spans from the first Monday to the last Sunday of a run of weeks', () => {
    expect(weekDateRange(START, 1, 4)).toBe('Nov 2 \u2013 29');
    expect(weekDateRange(START, 3, 8)).toBe('Nov 16 \u2013 Dec 27');
  });

  it('rejects a reversed range', () => {
    expect(weekDateRange(START, 4, 2)).toBe('');
  });
});

describe.each(['UTC', 'America/Denver', 'Pacific/Auckland', 'Pacific/Kiritimati'])('in the %s process zone', (zone) => {
  const originalTz = process.env.TZ;
  beforeAll(() => { process.env.TZ = zone; });
  afterAll(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it('keeps the calendar dates of a date-only start (no UTC back-shift)', () => {
    expect(describeProgramWeek({ week: 4, cycles: [], programStartDate: START }).dateRange).toBe('Nov 23 \u2013 29');
    expect(describeProgramWeek({ week: 5, cycles: [], programStartDate: START }).dateRange).toBe('Nov 30 \u2013 Dec 6');
  });

  it('snaps a mid-week start date back to its Monday', () => {
    // Wed 2026-11-04 belongs to the week of Mon Nov 2.
    expect(weekDateRange('2026-11-04', 1)).toBe('Nov 2 \u2013 8');
  });
});
