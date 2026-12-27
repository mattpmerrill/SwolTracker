import { describe, expect, it } from 'vitest';
import { buildProgramOverview, describePlanProgramAction, describeWeekRow } from './programOverviewSheet';
import { MEMBER_NEXT_PROGRAM_NOTE } from './programWrapUp';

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

  it('offers a review only for a program that has started', () => {
    const groups = buildProgramOverview({
      workoutProgram: { 1: threeDayWeek(), 9: threeDayWeek() },
      cycles: [cycle('c1', '4-Week Program', 1, 4), cycle('c3', 'Later', 9, 4)],
      actualCurrentWeek: 5,
      programStartDate: START,
      isDayDone: () => false,
      isDayMissed: () => false,
    });
    expect(groups.map((g) => [g.title, g.canReview])).toEqual([['Later', false], ['4-Week Program', true]]);

    const unprogrammed = buildProgramOverview({
      workoutProgram: { 1: threeDayWeek() }, cycles: [], actualCurrentWeek: 1,
      programStartDate: START, isDayDone: () => false, isDayMissed: () => false,
    });
    expect(unprogrammed.map((g) => g.canReview)).toEqual([false]);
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
    // The sheet shows one sentence for a program with no workouts at all, not a row of repeats.
    expect(strength.hasWorkouts).toBe(true);
    expect(groups[1].hasWorkouts).toBe(false);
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
      todayDayName: 'Monday',
      todayDate: '2026-12-07',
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

// The sheet's way to plan a whole program, at any time: the owner gets one action, a member the note.
describe('describePlanProgramAction', () => {
  const ended = cycle('c1', 'Old Block', 1, 4); // weeks 1-4
  const plan = (overrides) => describePlanProgramAction({ isOwner: true, cycles: [], cyclesLoaded: true, actualCurrentWeek: 12, ...overrides });

  it.each([
    ['no program at all', [], 12, { label: 'Plan a program', prominent: true }, 'top'],
    ['a program that ended 7 weeks ago and weeks in none since', [ended], 12, { label: 'Plan a program', prominent: true }, 'top'],
    ['a program that starts later, none now', [cycle('c2', 'Next Block', 14, 4)], 12, { label: 'Plan your next program', prominent: true }, 'top'],
    ['inside a program', [cycle('c3', 'Running', 10, 4)], 12, { label: 'Plan your next program', prominent: false }, 'bottom'],
    ['the last week of a program', [cycle('c3', 'Running', 9, 4)], 12, { label: 'Plan your next program', prominent: false }, 'bottom'],
  ])('offers the owner one action for %s', (_name, cycles, actualCurrentWeek, action, placement) => {
    expect(plan({ cycles, actualCurrentWeek })).toEqual({ action, note: '', placement });
  });

  it('is quiet and at the bottom when programs could not be loaded: it cannot say whether a program is running', () => {
    expect(plan({ cyclesLoaded: false, cycles: [] })).toEqual({ action: { label: 'Plan a program', prominent: false }, note: '', placement: 'bottom' });
  });

  it('gives a member the note and no action, in the place the action would have been', () => {
    for (const [cycles, placement] of [[[], 'top'], [[cycle('c3', 'Running', 10, 4)], 'bottom']]) {
      expect(plan({ isOwner: false, cycles })).toEqual({ action: null, note: MEMBER_NEXT_PROGRAM_NOTE, placement });
    }
    expect(plan({ isOwner: false, cyclesLoaded: false }).action).toBeNull();
    expect(plan({ isOwner: undefined }).action).toBeNull();
  });

  it('ignores garbage in the cycle list', () => {
    expect(plan({ cycles: [null, { startWeek: 'x' }] }).action).toMatchObject({ label: 'Plan a program' });
  });
});

describe('day marks in the overview grid', () => {
  const [group] = buildProgramOverview({
    workoutProgram: { 1: threeDayWeek(), 2: threeDayWeek() },
    cycles: [cycle('c1', 'Base', 1, 4)],
    actualCurrentWeek: 2,
    programStartDate: START,
    isDayDone: (week, day) => day === 'Monday',
    isDayMissed: () => false,
    isDayPartial: (week) => week === 1,
    todayDayName: 'Wednesday',
    todayDate: '2026-11-11',
  });

  it('tells a part-done day from a done one, and marks today in the current week only', () => {
    const [first, second] = group.weeks;
    expect([first.days[0].state, second.days[0].state]).toEqual(['partial', 'done']);
    expect(first.days.some((day) => day.isToday)).toBe(false);
    expect(second.days.filter((day) => day.isToday).map((day) => day.day)).toEqual(['Wednesday']);
  });

  it('marks a past training day with nothing recorded as not logged, in the grid and in words', () => {
    const [past] = buildProgramOverview({
      workoutProgram: { 2: threeDayWeek() },
      cycles: [cycle('c1', 'Base', 1, 4)],
      actualCurrentWeek: 2,
      programStartDate: START,
      isDayDone: () => false,
      isDayMissed: () => false,
      hasDayLogs: (week, day) => day === 'Wednesday',
      todayDayName: 'Friday',
      todayDate: '2026-11-13',
    });
    const week = past.weeks[1];
    expect(week.days.map((day) => day.state)).toEqual(['unlogged', 'rest', 'partial', 'rest', 'planned', 'rest', 'rest']);
    expect(describeWeekRow(week)).toContain('Monday Squat: not logged Wednesday Bench: part done Friday (today) Deadlift: planned');
  });

  it.each([
    ['next Monday, seen on the Saturday before', '2026-12-28', 'Saturday'],
    ['on a Thursday, seen two days later', '2026-12-24', 'Saturday'],
  ])('claims no day before the start was missed: a program starting %s', (_, programStartDate, todayDayName) => {
    const [first] = buildProgramOverview({
      workoutProgram: { 1: threeDayWeek() },
      cycles: [cycle('c1', 'Base', 1, 4)],
      actualCurrentWeek: 1,
      programStartDate,
      todayDayName,
      todayDate: '2026-12-26',
    });
    const states = first.weeks[0].days.map((day) => day.state);
    expect(states.slice(0, 3)).toEqual(['planned', 'rest', 'planned']);
  });

  it('puts a week row into words', () => {
    expect(describeWeekRow(group.weeks[1])).toBe(
      'Week 2 of 4, Nov 9 \u2013 15, this week. 1 of 3 sessions done. Monday Squat: done Wednesday (today) Bench: planned Friday Deadlift: planned',
    );
    expect(describeWeekRow(group.weeks[3])).toContain('Not planned yet.');
  });
});
