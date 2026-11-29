import { describe, expect, it } from 'vitest';
import { buildProgramStrip } from './programOverview';

// Monday 2026-11-02 is week 1: week 4 is Nov 23 - 29, week 5 is Nov 30 - Dec 6.
const START = '2026-11-02';

const cycle = (id, name, startWeek, weekCount, goal = null) => ({
  id, gymId: 'g1', name, goal, startWeek, weekCount,
  source: 'app', createdBy: null, createdAt: null, reviewedAt: null,
});

const training = (focus) => ({ focus, exercises: [{ name: 'Squat', sets: 3, reps: 5 }] });
const rest = { focus: 'Rest Day', exercises: [] };

/** Mon/Wed/Fri training, the rest empty: three planned sessions. */
const threeDayWeek = () => ({
  Monday: training('Squat'),
  Tuesday: rest,
  Wednesday: training('Bench'),
  Friday: training('Deadlift'),
});

const doneSet = (...keys) => (week, day) => keys.includes(`${week}-${day}`);

describe('buildProgramStrip', () => {
  const cycles = [cycle('a', 'Strength Block', 3, 4)]; // weeks 3-6
  const workoutProgram = { 3: threeDayWeek(), 4: threeDayWeek(), 5: threeDayWeek() };
  const base = {
    week: 4,
    actualCurrentWeek: 4,
    cycles,
    cyclesLoaded: true,
    programStartDate: START,
    workoutProgram,
    isDayDone: doneSet('3-Monday', '3-Wednesday', '3-Friday', '4-Monday'),
  };

  it('in a program: names it, labels the week and counts segments by planned and done days', () => {
    const strip = buildProgramStrip(base);
    expect(strip.kind).toBe('in_program');
    expect(strip.eyebrow).toBe('Strength Block');
    expect(strip.title).toBe('Week 2 of 4');
    expect(strip.detail).toBe('Nov 23 \u2013 29');
    expect(strip.weekSummary).toEqual({ planned: 3, done: 1 });
    expect(strip.weekSummaryLabel).toBe('1 of 3 sessions done');
    expect(strip.segmentsLabel).toBe('Week 2 of 4, 1 of 3 sessions done this week');
    expect(strip.segments.map((s) => [s.weekInCycle, s.planned, s.done, s.state])).toEqual([
      [1, 3, 3, 'done'],
      [2, 3, 1, 'current'],
      [3, 3, 0, 'upcoming'],
      [4, 0, 0, 'unplanned'], // week 6 has no program row
    ]);
    expect(strip.segments[1]).toMatchObject({ isViewed: true, isCurrent: true });
    expect(strip.segments[1].fraction).toBeCloseTo(1 / 3);
    expect(strip.segments[3].fraction).toBe(0);
  });

  it('marks the viewed week done once every scheduled session is done (rest days never count)', () => {
    const strip = buildProgramStrip({ ...base, isDayDone: () => true });
    expect(strip.weekSummary).toEqual({ planned: 3, done: 3 });
    expect(strip.segments[1].state).toBe('done');
  });

  it('marks the viewed week apart from the current week', () => {
    const strip = buildProgramStrip({ ...base, week: 3, viewedDay: 'Wednesday', isViewingToday: false });
    expect(strip.title).toBe('Week 1 of 4');
    expect(strip.isCurrentWeek).toBe(false);
    expect(strip.viewingLabel).toBe('Viewing Wednesday');
    expect(strip.segmentsLabel).toBe('Week 1 of 4, 3 of 3 sessions done this week');
    expect(strip.segments.filter((s) => s.isViewed).map((s) => s.week)).toEqual([3]);
    expect(strip.segments.filter((s) => s.isCurrent).map((s) => s.week)).toEqual([4]);
    expect(strip.segments[0].state).toBe('done');
  });

  it('says nothing planned when the viewed week has no sessions', () => {
    const strip = buildProgramStrip({ ...base, week: 6, actualCurrentWeek: 6 });
    expect(strip.title).toBe('Week 4 of 4');
    expect(strip.eyebrow).toBe('Strength Block \u00b7 Final week');
    expect(strip.detail).toBe('Dec 7 \u2013 13');
    expect(strip.weekSummaryLabel).toBe('Nothing planned');
    expect(strip.segmentsLabel).toBe('Week 4 of 4, nothing planned this week');
  });

  it('does not show "Viewing" when the lifter is on today', () => {
    expect(buildProgramStrip({ ...base, viewedDay: 'Monday', isViewingToday: true }).viewingLabel).toBeNull();
    expect(buildProgramStrip(base).viewingLabel).toBeNull();
  });

  it('between programs: a finished program names how long ago, with the date range as the title', () => {
    const strip = buildProgramStrip({ ...base, week: 9, actualCurrentWeek: 9 });
    expect(strip.kind).toBe('between');
    expect(strip.eyebrow).toBe('Last program finished 3 weeks ago');
    expect(strip.title).toBe('Dec 28 \u2013 Jan 3');
    expect(strip.detail).toBe('');
    expect(strip.segments).toEqual([]);
    expect(strip.segmentsLabel).toBe('');
  });

  it('between programs: one week after the end reads "last week"', () => {
    expect(buildProgramStrip({ ...base, week: 7, actualCurrentWeek: 7 }).eyebrow).toBe('Last program finished last week');
  });

  it('between programs: a gap before a later program is not "last program finished"', () => {
    const gap = [cycle('a', 'First', 1, 2), cycle('b', 'Second', 6, 2)];
    expect(buildProgramStrip({ ...base, cycles: gap, week: 4, actualCurrentWeek: 7 }).eyebrow).toBe('Between programs');
  });

  it('before the first program: kind between, not "no program"', () => {
    const strip = buildProgramStrip({ ...base, week: 1, actualCurrentWeek: 4 });
    expect(strip.kind).toBe('between');
    expect(strip.eyebrow).toBe('Before your first program');
  });

  it('no cycles at all: says "No program" and shows the date range', () => {
    const strip = buildProgramStrip({ ...base, cycles: [] });
    expect(strip.kind).toBe('no_program');
    expect(strip.eyebrow).toBe('No program');
    expect(strip.title).toBe('Nov 23 \u2013 29');
    expect(strip.segments).toEqual([]);
  });

  it('cycles that could not be loaded never claim "No program", even if cycles are passed', () => {
    const strip = buildProgramStrip({ ...base, cyclesLoaded: false });
    expect(strip.kind).toBe('no_program');
    expect(strip.eyebrow).toBe('');
    expect(strip.title).toBe('Nov 23 \u2013 29');
    expect(strip.segments).toEqual([]);
  });

  it('survives a missing program and missing lookups', () => {
    const strip = buildProgramStrip({ ...base, workoutProgram: undefined, isDayDone: undefined });
    expect(strip.weekSummary).toEqual({ planned: 0, done: 0 });
    expect(strip.segments.every((s) => s.state === 'unplanned')).toBe(true);
  });

  it('never puts the running week number in a label', () => {
    const late = buildProgramStrip({ ...base, week: 44, actualCurrentWeek: 44, cycles: [] });
    expect(`${late.eyebrow}|${late.title}|${late.detail}`).not.toMatch(/44/);
  });
});
