import { describe, expect, it } from 'vitest';
import { buildProgramStatus, buildProgramStrip } from './programOverview';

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
    // The program name leads so a narrow screen truncates the tail (the day), not the name.
    expect(strip.topLine).toBe('Strength Block \u00b7 Viewing Wednesday');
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

  it('keeps the program name first on the top line in the final week, and shows the day alone when there is no eyebrow', () => {
    const finalWeek = buildProgramStrip({ ...base, week: 6, actualCurrentWeek: 6, viewedDay: 'Saturday', isViewingToday: false });
    expect(finalWeek.topLine).toBe('Strength Block \u00b7 Final week \u00b7 Viewing Saturday');
    const unknown = buildProgramStrip({ ...base, cyclesLoaded: false, viewedDay: 'Saturday', isViewingToday: false });
    expect(unknown.eyebrow).toBe('');
    expect(unknown.topLine).toBe('Viewing Saturday');
  });

  it('does not show "Viewing" when the lifter is on today', () => {
    expect(buildProgramStrip({ ...base, viewedDay: 'Monday', isViewingToday: true }).viewingLabel).toBeNull();
    expect(buildProgramStrip(base).viewingLabel).toBeNull();
    expect(buildProgramStrip(base).topLine).toBe('Strength Block');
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

// The strip tells an owner whose current week is in no program that one can be planned. It never says so
// to a member, inside a program, for a week that is not the current one, or while programs are unknown.
describe('buildProgramStrip: the hint to plan a program', () => {
  const ended = [cycle('a', 'Old Block', 1, 4)]; // ended 7 weeks before week 12
  const base = {
    week: 12, actualCurrentWeek: 12, cycles: ended, cyclesLoaded: true, programStartDate: START,
    workoutProgram: { 12: threeDayWeek() }, isDayDone: () => false, isOwner: true,
  };

  it.each([
    ['an owner whose last program ended long ago', {}, 'Plan a program'],
    ['an owner with no program at all', { cycles: [] }, 'Plan a program'],
    ['an owner between two programs', { cycles: [...ended, cycle('b', 'Next Block', 14, 4)] }, 'Plan a program'],
    ['an owner before the first program', { cycles: [cycle('b', 'First Block', 14, 4)] }, 'Plan a program'],
    ['a member', { isOwner: false }, ''],
    ['no role given', { isOwner: undefined }, ''],
    ['an owner inside a program', { cycles: [cycle('c', 'Running', 10, 4)] }, ''],
    ['an owner in a program\'s final week', { cycles: [cycle('c', 'Running', 9, 4)] }, ''],
    ['programs still loading or failed to load', { cyclesLoaded: false, cycles: [] }, ''],
    ['an owner looking at another week', { week: 11 }, ''],
    // The "Today" pill takes the end of the row then, and a long date range would squeeze the hint.
    ['an owner looking at another day of this week', { isViewingToday: false, viewedDay: 'Monday' }, ''],
  ])('%s', (_name, overrides, expected) => {
    expect(buildProgramStrip({ ...base, ...overrides }).planHint).toBe(expected);
  });
});

describe('buildProgramStatus', () => {
  const block = cycle('a', 'Strength Block', 3, 4, 'Build the squat'); // weeks 3-6
  const workoutProgram = { 3: threeDayWeek(), 4: threeDayWeek(), 5: threeDayWeek(), 6: threeDayWeek() };
  const base = {
    week: 4,
    cycles: [block],
    cyclesLoaded: true,
    programStartDate: START,
    workoutProgram,
    isDayDone: doneSet('3-Monday', '3-Wednesday', '3-Friday', '4-Monday'),
  };

  it('inside a program: Week N of M, the name, the goal, the range and sessions so far', () => {
    const status = buildProgramStatus(base);
    expect(status.kind).toBe('in_program');
    expect(status.headline).toBe('Week 2 of 4');
    expect(status.subline).toBe('Strength Block');
    expect(status.goal).toBe('Build the squat');
    expect(status.programRange).toBe('Nov 16 \u2013 Dec 13');
    expect(status.weekLabel).toBe('This week: Week 2 of 4');
    expect(status.sessions).toEqual({ planned: 6, done: 4 });
    expect(status.sessionsLabel).toBe('4 of 6 sessions done in weeks 1\u20132');
    expect(buildProgramStatus({ ...base, week: 3 }).sessionsLabel).toBe('3 of 3 sessions done in week 1');
  });

  it('counts only the weeks up to and including the viewed week, not the rest of the program', () => {
    expect(buildProgramStatus({ ...base, week: 3 }).sessions).toEqual({ planned: 3, done: 3 });
    expect(buildProgramStatus({ ...base, week: 6 }).sessions).toEqual({ planned: 12, done: 4 });
  });

  it('counts sessions the way the strip does: a week with no program row adds nothing', () => {
    const status = buildProgramStatus({ ...base, workoutProgram: { 3: threeDayWeek() } });
    expect(status.sessions).toEqual({ planned: 3, done: 3 });
    const none = buildProgramStatus({ ...base, workoutProgram: {} });
    expect(none.sessionsLabel).toBe('No sessions planned yet');
  });

  it('omits the goal when the program has none', () => {
    expect(buildProgramStatus({ ...base, cycles: [cycle('a', 'Block', 3, 4)] }).goal).toBeNull();
  });

  it('after the last program: Finished and its name', () => {
    const status = buildProgramStatus({ ...base, week: 9 });
    expect(status.kind).toBe('finished');
    expect(status.headline).toBe('Finished');
    expect(status.subline).toBe('Last program: Strength Block');
    expect(status.weekLabel).toBe('This week: Dec 28 \u2013 Jan 3');
    expect(status.sessionsLabel).toBe('');
  });

  it('between two programs it is not Finished: it is No program with the date range', () => {
    const status = buildProgramStatus({ ...base, cycles: [block, cycle('b', 'Peak', 10, 2)], week: 8 });
    expect(status.kind).toBe('none');
    expect(status.headline).toBe('No program');
    expect(status.subline).toBe('Dec 21 \u2013 27');
  });

  it('with no programs: No program and the date range', () => {
    const status = buildProgramStatus({ ...base, cycles: [] });
    expect(status.kind).toBe('none');
    expect(status.headline).toBe('No program');
    expect(status.subline).toBe('Nov 23 \u2013 29');
    expect(status.weekLabel).toBe('This week: Nov 23 \u2013 29');
  });

  it('when cycles could not be loaded: only the date range, never No program', () => {
    // Rows may even be present in the list; an unloaded flag must still win.
    const status = buildProgramStatus({ ...base, cyclesLoaded: false });
    expect(status.kind).toBe('unknown');
    expect(status.headline).toBe('Nov 23 \u2013 29');
    expect(status.subline).toBe('This week');
    expect(status.weekLabel).toBe('This week: Nov 23 \u2013 29');
    expect(JSON.stringify(status)).not.toMatch(/No program|Strength Block/);
  });

  it('does not print an empty or broken label when the start date is unusable', () => {
    const unknown = buildProgramStatus({ ...base, cyclesLoaded: false, programStartDate: 'garbage' });
    expect(unknown.headline).toBe('This week');
    expect(unknown.subline).toBe('');
    expect(unknown.weekLabel).toBe('');
    const none = buildProgramStatus({ ...base, cycles: [], programStartDate: null });
    expect(none.headline).toBe('No program');
    expect(none.subline).toBe('');
    expect(JSON.stringify(none)).not.toMatch(/NaN|undefined|Invalid/);
  });

  it('never exposes the running week number', () => {
    const late = buildProgramStatus({ ...base, week: 44, cycles: [cycle('c', 'Long Block', 40, 12)] });
    expect(late.headline).toBe('Week 5 of 12');
    expect(JSON.stringify(late)).not.toMatch(/44/);
  });
});
