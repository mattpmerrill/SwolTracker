import { describe, expect, it } from 'vitest';
import { buildProgramOverview, buildProgramStrip } from './programOverview';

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

describe('buildProgramOverview', () => {
  const cycles = [cycle('c1', '4-Week Program', 1, 4), cycle('c2', 'Strength Base', 5, 4, 'Bigger squat')];

  it('orders groups newest first and weeks ascending, and gives Earlier training to weeks before the first cycle', () => {
    const workoutProgram = { 1: threeDayWeek(), 2: threeDayWeek(), 7: threeDayWeek() };
    const groups = buildProgramOverview({
      workoutProgram,
      cycles: [cycle('c2', 'Strength Base', 5, 4)],
      actualCurrentWeek: 7,
      programStartDate: START,
      isDayDone: () => false,
      isDayMissed: () => false,
    });
    expect(groups.map((g) => g.title)).toEqual(['Strength Base', 'Earlier training']);
    expect(groups[0].weeks.map((w) => w.week)).toEqual([5, 6, 7, 8]);
    expect(groups[1].weeks.map((w) => w.week)).toEqual([1, 2]);
  });

  it('lists every cycle week, with "not planned" for a week without a program row', () => {
    const groups = buildProgramOverview({
      workoutProgram: { 5: threeDayWeek() },
      cycles,
      actualCurrentWeek: 5,
      programStartDate: START,
      isDayDone: () => false,
      isDayMissed: () => false,
    });
    const strength = groups[0];
    expect(strength.weeks).toHaveLength(4);
    const unplanned = strength.weeks[2];
    expect(unplanned).toMatchObject({ week: 7, hasProgram: false, planned: 0, done: 0, days: [] });
    expect(strength.weeks[0].hasProgram).toBe(true);
    // Week 1-4 have no row either but still show under their cycle.
    expect(groups[1].weeks.map((w) => w.hasProgram)).toEqual([false, false, false, false]);
  });

  it('labels weeks by position inside a program and by date outside one', () => {
    const groups = buildProgramOverview({
      workoutProgram: { 9: threeDayWeek() },
      cycles,
      actualCurrentWeek: 9,
      programStartDate: START,
      isDayDone: () => false,
      isDayMissed: () => false,
    });
    expect(groups[0]).toMatchObject({ title: 'Other weeks', cycle: null, isCurrent: true });
    expect(groups[0].weeks[0].label).toBe(groups[0].weeks[0].dateRange);
    expect(groups[2].weeks.map((w) => w.label)).toEqual(['Week 1 of 4', 'Week 2 of 4', 'Week 3 of 4', 'Week 4 of 4']);
    expect(groups[2].dateRange).toBe('Nov 2 \u2013 29');
  });

  it('classifies days as done, missed, planned and rest, and totals sessions per group', () => {
    const groups = buildProgramOverview({
      workoutProgram: { 5: threeDayWeek(), 6: threeDayWeek() },
      cycles,
      actualCurrentWeek: 6,
      programStartDate: START,
      isDayDone: doneSet('5-Monday', '5-Friday', '6-Monday'),
      isDayMissed: doneSet('5-Wednesday'),
    });
    const strength = groups[0];
    const week5 = strength.weeks[0];
    expect(week5.days.map((d) => d.state)).toEqual(['done', 'rest', 'missed', 'rest', 'done', 'rest', 'rest']);
    expect(week5.days[0]).toEqual({ day: 'Monday', focus: 'Squat', state: 'done' });
    expect(week5.days[1]).toEqual({ day: 'Tuesday', focus: 'Rest Day', state: 'rest' });
    expect(week5.days[3]).toEqual({ day: 'Thursday', focus: '', state: 'rest' });
    expect(week5).toMatchObject({ planned: 3, done: 2 });
    expect(strength.weeks[1].days.map((d) => d.state)).toEqual(['done', 'rest', 'planned', 'rest', 'planned', 'rest', 'rest']);
    expect(strength).toMatchObject({ sessionsPlanned: 6, sessionsDone: 3, isCurrent: true, defaultOpen: true });
    expect(strength.progressLabel).toBe('Week 2 of 4');
    expect(strength.weeks.filter((w) => w.isCurrent).map((w) => w.week)).toEqual([6]);
  });

  it('a day that is both completed and marked skipped reads as done', () => {
    const groups = buildProgramOverview({
      workoutProgram: { 5: threeDayWeek() },
      cycles,
      actualCurrentWeek: 5,
      programStartDate: START,
      isDayDone: doneSet('5-Monday'),
      isDayMissed: doneSet('5-Monday'),
    });
    expect(groups[0].weeks[0].days[0].state).toBe('done');
  });

  it('opens only the current group by default; past ones stay closed', () => {
    const groups = buildProgramOverview({
      workoutProgram: {},
      cycles,
      actualCurrentWeek: 6,
      programStartDate: START,
      isDayDone: () => false,
      isDayMissed: () => false,
    });
    expect(groups.map((g) => [g.title, g.defaultOpen])).toEqual([
      ['Strength Base', true],
      ['4-Week Program', false],
    ]);
    expect(groups[1].progressLabel).toBe('4 weeks');
  });

  it('opens the newest group when no program is current and it is small', () => {
    const groups = buildProgramOverview({
      workoutProgram: {},
      cycles,
      actualCurrentWeek: 12,
      programStartDate: START,
      isDayDone: () => false,
      isDayMissed: () => false,
    });
    expect(groups.map((g) => g.defaultOpen)).toEqual([true, false]);
  });

  it('an account with weeks but no cycles gets one "Other weeks" group, closed when it is long', () => {
    const workoutProgram = {};
    for (let w = 1; w <= 44; w += 1) workoutProgram[w] = threeDayWeek();
    const groups = buildProgramOverview({
      workoutProgram,
      cycles: [],
      actualCurrentWeek: 44,
      programStartDate: START,
      isDayDone: doneSet('44-Monday'),
      isDayMissed: () => false,
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      cycle: null, title: 'Other weeks', progressLabel: '44 weeks', sessionsPlanned: 132, sessionsDone: 1, isCurrent: true,
    });
    expect(groups[0].weeks[43].label).toBe(groups[0].weeks[43].dateRange);
    expect(groups[0].weeks.some((w) => /44/.test(w.label))).toBe(false);
  });

  it('keeps a long run of unlabelled weeks closed when nothing is current', () => {
    const workoutProgram = {};
    for (let w = 1; w <= 20; w += 1) workoutProgram[w] = threeDayWeek();
    const groups = buildProgramOverview({
      workoutProgram, cycles: [], actualCurrentWeek: 30, programStartDate: START,
      isDayDone: () => false, isDayMissed: () => false,
    });
    expect(groups[0].defaultOpen).toBe(false);
  });

  it('returns no groups for an empty account', () => {
    expect(buildProgramOverview({
      workoutProgram: {}, cycles: [], actualCurrentWeek: 1, programStartDate: START,
    })).toEqual([]);
    expect(buildProgramOverview({ workoutProgram: undefined, cycles: undefined, actualCurrentWeek: 1, programStartDate: START })).toEqual([]);
  });
});
