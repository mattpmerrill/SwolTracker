import { describe, expect, it } from 'vitest';
import { buildProgramReview, deriveMaxChanges, describeReviewHeader, programDateBounds, programFromWeekRange, programReviewRange, reviewLinesFor, reviewReadArgs } from './programReview';

const START = '2026-10-05'; // a Monday: week 1 is Oct 5 - 11, week 4 ends Sun Nov 1
const cycle = (overrides = {}) => ({
  id: 'c1', gymId: 'g1', name: 'Strength Base', goal: 'Build a bigger squat', startWeek: 1, weekCount: 4,
  source: 'app', createdBy: null, createdAt: null, reviewedAt: null, ...overrides,
});
const day = (focus) => ({ focus, exercises: [{ name: 'Bench Press' }] });
const week = () => ({ Monday: day('Upper'), Wednesday: day('Lower'), Friday: day('Full') });
const workoutProgram = { 1: week(), 2: week(), 3: week(), 4: week() };

const set = (day_name, exercise_name, actual_weight, actual_reps) => ({ day_name, exercise_name, actual_weight, actual_reps });
const row = (week_number, { done = [], missed = [], sets = [] } = {}) => ({
  week_number, completed_days: done, missed_days: missed.map(([day_name, reason]) => ({ day_name, reason })), sets,
});
const emptyWeeks = (n) => Array.from({ length: n }, (_, i) => row(i + 1));

// 12 planned: 7 done, 3 skipped (Friday twice for travel), 2 not logged.
const fullData = (overrides = {}) => ({
  weeks: [
    row(1, { done: ['Monday', 'Wednesday'], missed: [['Friday', 'travel']], sets: [set('Monday', 'Bench Press', 185, 5), set('Monday', 'Bench Press', 135, 8)] }),
    row(2, { done: ['Monday', 'Wednesday', 'Friday'], sets: [set('Monday', 'Bench Press', 195, 5), set('Wednesday', 'Squat', 245, 5)] }),
    row(3, { done: ['Monday'], missed: [['Wednesday', 'sick'], ['Friday', 'Travel']], sets: [set('Monday', 'Bench Press', 200, 5), set('Monday', 'Squat', 100, 15)] }),
    row(4, { done: ['Wednesday'], sets: [set('Wednesday', 'Bench Press', 205, 5), set('Wednesday', 'Overhead Press', 95, 5)] }),
  ],
  maxes: { 'Bench Press': 225, Squat: 315 },
  maxRows: [
    { exercise_name: 'Bench Press', weight_lbs: 225, recorded_at: '2026-10-20T12:00:00+00:00' },
    { exercise_name: 'Squat', weight_lbs: 315, recorded_at: '2026-10-21T12:00:00+00:00' },
    { exercise_name: 'Deadlift', weight_lbs: 410, recorded_at: '2026-10-10T12:00:00+00:00' },
    { exercise_name: 'Deadlift', weight_lbs: 400, recorded_at: '2026-10-25T12:00:00+00:00' },
  ],
  baselineMaxRows: [
    { exercise_name: 'Bench Press', weight_lbs: 215, recorded_at: '2026-09-01T12:00:00+00:00' },
    { exercise_name: 'Bench Press', weight_lbs: 200, recorded_at: '2026-08-01T12:00:00+00:00' },
    { exercise_name: 'Deadlift', weight_lbs: 400, recorded_at: '2026-09-02T12:00:00+00:00' },
  ],
  blockScores: [
    { week_number: 2, day_name: 'Saturday', block_id: 'forge', benchmark: 'forge', score_type: 'amrap', rounds: 5, reps: 10, time_seconds: null, capped: false },
    { week_number: 4, day_name: 'Saturday', block_id: 'forge', benchmark: 'forge', score_type: 'amrap', rounds: 6, reps: 2, time_seconds: null, capped: false },
    { week_number: 3, day_name: 'Saturday', block_id: 'angie-run', benchmark: null, score_type: 'for_time', rounds: null, reps: null, time_seconds: 612, capped: false },
  ],
  truncated: false,
  ...overrides,
});

const review = (overrides = {}) => buildProgramReview({
  cycle: cycle(), data: fullData(), workoutProgram, programStartDate: START, actualCurrentWeek: 6, ...overrides,
});

describe('buildProgramReview: a finished program with data', () => {
  it('counts sessions with the strip\'s counter and works out adherence', () => {
    const model = review();
    expect(model.scope).toBe('complete');
    expect(model.sessions).toEqual({ planned: 12, done: 7, skipped: 3, unaccounted: 2, adherencePct: 58 });
    expect(model.unaccountedLabel).toBe('Not logged');
  });

  it('labels every week inside the program and never by its running number', () => {
    const model = review();
    expect(model.weeks.map((w) => w.label)).toEqual(['Week 1 of 4', 'Week 2 of 4', 'Week 3 of 4', 'Week 4 of 4']);
    expect(model.weeks[0]).toMatchObject({ dateRange: 'Oct 5 \u2013 11', planned: 3, done: 2, skipped: 1 });
    expect(model.weeks[2]).toMatchObject({ planned: 3, done: 1, skipped: 2 });
    expect(JSON.stringify(model)).not.toMatch(/Week (5|6|7|8|9)\b/);
  });

  it('carries the title, program name, goal and the whole program\'s date range', () => {
    expect(review()).toMatchObject({ title: 'Program review', programName: 'Strength Base', goal: 'Build a bigger squat', dateRange: 'Oct 5 \u2013 Nov 1' });
  });

  it('writes a headline and sentences that match the numbers', () => {
    const model = review();
    expect(model.headline).toBe('7 of 12 sessions done');
    expect(model.lines).toEqual([
      'That is 58% of the sessions planned; 3 skipped, 2 not logged.',
      'Bench Press estimated 1RM is up 25 lb, from 215 to 240 lb.',
    ]);
  });

  it('trends a tracked lift from its first to its last week with real logged sets, rounded like Progress', () => {
    // 185 x 5 -> 215.8 -> 215; 205 x 5 -> 239.2 -> 240. The 135 x 8 set never beats the week's best.
    expect(review().lifts).toEqual([
      { lift: 'Bench Press', firstLabel: 'Week 1 of 4', firstE1rm: 215, lastLabel: 'Week 4 of 4', lastE1rm: 240, change: 25 },
    ]);
  });

  it('leaves out a lift with fewer than two weeks of estimable sets, or no tracked max', () => {
    const lifts = review().lifts.map((l) => l.lift);
    expect(lifts).not.toContain('Squat'); // one estimable week (2); the 15 reps in week 3 are no estimate
    expect(lifts).not.toContain('Overhead Press'); // no recorded max, one week
    const squatOnlyOnce = fullData({ weeks: [row(2, { sets: [set('Monday', 'Squat', 245, 5)] }), ...emptyWeeks(4).filter((w) => w.week_number !== 2)] });
    expect(review({ data: squatOnlyOnce }).lifts).toEqual([]);
  });

  it('counts a lift with estimable sets in two different weeks', () => {
    // 225 x 5 -> 262.5 -> 265 (half rounds up); 245 x 5 -> 285.8 -> 285.
    const data = fullData({
      weeks: [row(1, { sets: [set('Monday', 'Squat', 225, 5)] }), row(2, { sets: [set('Monday', 'Squat', 245, 5)] }), row(3), row(4)],
    });
    expect(review({ data }).lifts).toEqual([
      { lift: 'Squat', firstLabel: 'Week 1 of 4', firstE1rm: 265, lastLabel: 'Week 2 of 4', lastE1rm: 285, change: 20 },
    ]);
  });

  it('lists maxes updated inside the program with their old and new values', () => {
    expect(review().maxChanges).toEqual([
      { lift: 'Bench Press', from: 215, to: 225 },
      { lift: 'Squat', from: null, to: 315 }, // first max ever recorded: no old value to show
    ]); // Deadlift went 400 -> 410 -> 400: no net change
  });

  it('keeps the best score per benchmark and type', () => {
    expect(review().blockScores).toEqual([
      { key: 'angie-run|for_time', label: 'Angie Run', type: 'For Time', score: '10:12', weekLabel: 'Week 3 of 4', attempts: 1 },
      { key: 'forge|amrap', label: 'Forge', type: 'AMRAP', score: '6 rounds + 2 reps', weekLabel: 'Week 4 of 4', attempts: 2 },
    ]);
  });

  it('names the weekday skipped most and its most common reason', () => {
    expect(review().skippedDay).toEqual({
      day: 'Friday',
      count: 2,
      reason: 'travel',
      reasonCount: 2,
      text: 'You skipped Friday 2 times, more than any other day.',
      reasonText: 'Most common reason: travel (2 times).',
    });
  });

  it('warns when the sets read was cut short', () => {
    expect(review({ data: fullData({ truncated: true }) }).notes).toEqual(['Some logged sets were not loaded, so the lift numbers may be incomplete.']);
    expect(review().notes).toEqual([]);
  });

  it('says so when the scores could not be loaded, instead of showing none as if there were none', () => {
    const model = review({ data: fullData({ blockScores: null }) });
    expect(model.blockScores).toEqual([]);
    expect(model.notes).toEqual(['Scores for timed blocks could not be loaded, so they are left out.']);
  });
});

describe('header and notes the sheet shows without further decisions', () => {
  it('describes the program for the header before any data has loaded', () => {
    expect(describeReviewHeader({ cycle: cycle(), programStartDate: START, actualCurrentWeek: 6 })).toEqual({
      title: 'Program review', programName: 'Strength Base', goal: 'Build a bigger squat', dateRange: 'Oct 5 \u2013 Nov 1', scope: 'complete', scopeLabel: '',
    });
    expect(describeReviewHeader({ cycle: cycle({ goal: '' }), programStartDate: START, actualCurrentWeek: 4 }))
      .toMatchObject({ goal: null, scope: 'so_far', scopeLabel: 'Program so far' });
  });

  it('explains a missing strength trend only when there were sessions to learn from', () => {
    const noSets = fullData({ weeks: [row(1, { done: ['Monday'] }), ...emptyWeeks(4).slice(1)] });
    expect(review({ data: noSets }).liftsNote).toMatch(/no strength trend/);
    expect(review().liftsNote).toBe('');
    expect(review({ data: { weeks: emptyWeeks(4) } }).liftsNote).toBe('');
  });

  it('gives each week the share done for its bar', () => {
    expect(review().weeks.map((w) => Math.round(w.fraction * 100))).toEqual([67, 100, 33, 33]);
    expect(review({ workoutProgram: {} }).weeks.map((w) => w.fraction)).toEqual([0, 0, 0, 0]);
  });
});

describe('buildProgramReview: a program still running', () => {
  it('covers only the weeks that have started and says "so far"', () => {
    const model = review({ actualCurrentWeek: 3 });
    expect(model.scope).toBe('so_far');
    expect(model.weeks.map((w) => w.week)).toEqual([1, 2, 3]);
    expect(model.sessions).toMatchObject({ planned: 9, done: 6, skipped: 3, unaccounted: 0 });
    expect(model.headline).toBe('6 of 9 sessions done so far');
    expect(model.lines[0]).toBe('That is 67% of the sessions planned so far; 3 skipped.');
    expect(model.unaccountedLabel).toBe('Still open');
  });

  it('is still "so far" in the final week, and calls open days open rather than not logged', () => {
    const model = review({ actualCurrentWeek: 4 });
    expect(model.scope).toBe('so_far');
    expect(model.weeks).toHaveLength(4);
    expect(model.headline).toBe('7 of 12 sessions done so far');
    expect(model.lines[0]).toBe('That is 58% of the sessions planned so far; 3 skipped, 2 still open.');
  });
});

describe('buildProgramReview: little or no data', () => {
  it('says plainly that nothing was logged, with no praise and no empty sections', () => {
    const model = review({ data: { weeks: emptyWeeks(4), maxes: {}, maxRows: [], baselineMaxRows: [], blockScores: [], truncated: false } });
    expect(model.headline).toBe('No sessions were logged in this program');
    expect(model.lines).toEqual([]);
    expect(model.sessions).toEqual({ planned: 12, done: 0, skipped: 0, unaccounted: 12, adherencePct: 0 });
    expect([model.lifts, model.maxChanges, model.blockScores]).toEqual([[], [], []]);
    expect(model.skippedDay).toBeNull();
  });

  it('mentions skips when that is all there is', () => {
    const data = fullData({ weeks: [row(1, { missed: [['Monday', null], ['Friday', null]] }), ...emptyWeeks(4).slice(1)], maxRows: [], blockScores: [] });
    const model = review({ data });
    expect(model.headline).toBe('No sessions were logged in this program');
    expect(model.lines).toEqual(['2 planned sessions were skipped.']);
  });

  it('handles a failed or missing read as no data without throwing', () => {
    const model = review({ data: null });
    expect(model.headline).toBe('No sessions were logged in this program');
    expect(model.weeks).toHaveLength(4);
  });

  it('says nothing was planned when the weeks have no workouts', () => {
    const model = review({ workoutProgram: {} });
    expect(model.sessions.adherencePct).toBeNull();
    expect(model.headline).toBe('No workouts were planned in this program');
    expect(review({ workoutProgram: {}, actualCurrentWeek: 2 }).headline).toBe('No workouts are planned in this program yet');
  });

  it('a fully done program reads as exactly that', () => {
    const data = fullData({ weeks: [1, 2, 3, 4].map((n) => row(n, { done: ['Monday', 'Wednesday', 'Friday'] })), maxRows: [], blockScores: [] });
    const model = review({ data });
    expect(model.headline).toBe('12 of 12 sessions done');
    expect(model.lines).toEqual(['That is 100% of the sessions planned.']);
  });
});

describe('buildProgramReview: strength sentences stay true', () => {
  const liftData = (first, last) => fullData({
    weeks: [row(1, { sets: [set('Monday', 'Bench Press', first, 5)] }), row(2), row(3), row(4, { sets: [set('Monday', 'Bench Press', last, 5)] })],
    maxRows: [],
  });

  it('says down when the lift went down, and held when it did not move', () => {
    expect(review({ data: liftData(205, 185) }).lines.at(-1)).toBe('Bench Press estimated 1RM is down 25 lb, from 240 to 215 lb.');
    expect(review({ data: liftData(185, 185) }).lines.at(-1)).toBe('Bench Press estimated 1RM held at 215 lb.');
  });

  it('falls back to the number of updated maxes when there is no lift trend', () => {
    const data = fullData({ weeks: emptyWeeks(4) });
    expect(review({ data }).lines).toEqual(['2 maxes were updated during this program.']);
  });
});

describe('the two lift cards agree', () => {
  // Bench, Squat and Deadlift all have a trend AND a max change here, in an order the old trend
  // order (by logged weight) did not share with the alphabetical max list.
  const twoLifts = () => fullData({
    weeks: [
      row(1, { sets: [set('Monday', 'Squat', 225, 5), set('Monday', 'Bench Press', 135, 5)] }),
      row(2, { sets: [set('Monday', 'Squat', 245, 5), set('Monday', 'Bench Press', 145, 5)] }),
      row(3), row(4),
    ],
  });

  it('lists the lifts by name in both cards, the same order', () => {
    const model = review({ data: twoLifts() });
    expect(model.lifts.map((l) => l.lift)).toEqual(['Bench Press', 'Squat']);
    const shared = model.maxChanges.map((m) => m.lift).filter((lift) => model.lifts.some((l) => l.lift === lift));
    expect(shared).toEqual(model.lifts.map((l) => l.lift));
  });

  it('says why an estimate can sit below a recorded max, and points to the maxes only when they are listed', () => {
    const withMaxes = review({ data: twoLifts() });
    expect(withMaxes.liftsExplanation).toBe('Estimated from the weights and reps you logged, so it can read lower than a max you recorded. Recorded maxes are listed below.');
    const noMaxes = review({ data: fullData({ ...twoLifts(), maxRows: [], baselineMaxRows: [] }) });
    expect(noMaxes.maxChanges).toEqual([]);
    expect(noMaxes.liftsExplanation).toBe('Estimated from the weights and reps you logged, so it can read lower than a max you recorded.');
  });

  it('has no explanation when there are no lifts to explain', () => {
    expect(review({ data: fullData({ weeks: emptyWeeks(4) }) }).liftsExplanation).toBe('');
  });
});

describe('reviewLinesFor', () => {
  it('is empty for no review', () => {
    expect(reviewLinesFor(null)).toEqual([]);
    expect(reviewLinesFor(undefined)).toEqual([]);
  });

  it('writes plain sentences from the review: program, sessions, the biggest lift moves, the skipped day', () => {
    const data = fullData({
      weeks: [
        row(1, { done: ['Monday', 'Wednesday'], missed: [['Friday', 'travel']], sets: [set('Monday', 'Bench Press', 185, 5), set('Monday', 'Squat', 225, 5)] }),
        row(2, { done: ['Monday'], sets: [set('Monday', 'Bench Press', 195, 5), set('Monday', 'Squat', 245, 5)] }),
        row(3, { missed: [['Friday', 'Travel']] }),
        row(4, { sets: [set('Monday', 'Bench Press', 205, 5), set('Monday', 'Squat', 235, 5)] }),
      ],
    });
    const lines = reviewLinesFor(review({ data }));
    expect(lines[0]).toBe('Last program: Strength Base, goal: Build a bigger squat.');
    expect(lines[1]).toMatch(/^\d+ of 12 planned sessions done, 2 skipped\.$/);
    expect(lines.find((line) => line.startsWith('Bench Press'))).toBe('Bench Press estimated 1RM rose from 215 to 240 lb (+25 lb).');
    expect(lines.find((line) => line.startsWith('Squat'))).toBe('Squat estimated 1RM rose from 265 to 275 lb (+10 lb).');
    expect(lines.at(-1)).toBe('You skipped Friday 2 times, more than any other day. Most common reason: travel (2 times).');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.length).toBeLessThanOrEqual(6);
  });

  it('puts the lift that moved most first among the lifts, says "fell" for a drop, and keeps three at most', () => {
    const lifts = [
      { lift: 'A', firstE1rm: 100, lastE1rm: 105, change: 5 },
      { lift: 'B', firstE1rm: 200, lastE1rm: 190, change: -10 },
      { lift: 'C', firstE1rm: 300, lastE1rm: 330, change: 30 },
      { lift: 'D', firstE1rm: 150, lastE1rm: 152, change: 2 },
    ];
    const lines = reviewLinesFor({ programName: 'P', goal: null, scope: 'complete', sessions: { planned: 4, done: 4, skipped: 0 }, lifts, skippedDay: null });
    expect(lines).toEqual([
      'Last program: P.',
      '4 of 4 planned sessions done.',
      'C estimated 1RM rose from 300 to 330 lb (+30 lb).',
      'B estimated 1RM fell from 200 to 190 lb (-10 lb).',
      'A estimated 1RM rose from 100 to 105 lb (+5 lb).',
    ]);
  });

  it('says "so far" for a running program and never invents what a review does not hold', () => {
    const lines = reviewLinesFor(review({ data: fullData({ weeks: emptyWeeks(4), maxRows: [] }), actualCurrentWeek: 2 }));
    expect(lines).toEqual(['Last program: Strength Base, goal: Build a bigger squat.', '0 of 6 planned sessions done so far.']);
  });

  it('says so when nothing was planned or when every lift held steady', () => {
    const empty = reviewLinesFor(review({ workoutProgram: {} }));
    expect(empty[1]).toBe('No workouts were planned in it.');
    const held = reviewLinesFor({ programName: 'P', goal: 'G', scope: 'complete', sessions: { planned: 2, done: 2, skipped: 0 }, lifts: [{ lift: 'A', firstE1rm: 100, lastE1rm: 100, change: 0 }], skippedDay: null });
    expect(held).toContain('The estimated 1RM of every main lift held steady.');
  });
});

describe('skipped weekday', () => {
  const skipData = (missed) => fullData({ weeks: missed.map(([week_number, ...entries]) => row(week_number, { missed: entries })) });
  const skipped = (entries) => review({ data: skipData(entries) }).skippedDay;

  it('needs the same day skipped at least twice', () => {
    expect(skipped([[1, ['Friday', 'travel']], [2, ['Monday', 'travel']]])).toBeNull();
    expect(skipped([[1, ['Friday', 'travel']], [2, ['Friday', null]]])).toMatchObject({ day: 'Friday', count: 2, reason: 'travel', reasonCount: 1 });
  });

  it('groups reasons without caring about case, and keeps the first spelling', () => {
    expect(skipped([[1, ['Monday', 'Sick']], [2, ['Monday', 'sick']], [3, ['Monday', 'work']]])).toMatchObject({ day: 'Monday', count: 3, reason: 'Sick', reasonCount: 2 });
  });

  it('has no reason line when none was given, and prefers the earlier weekday on a tie', () => {
    const result = skipped([[1, ['Friday', null], ['Monday', null]], [2, ['Friday', null], ['Monday', null]]]);
    expect(result).toMatchObject({ day: 'Monday', count: 2, reason: null, reasonText: '' });
  });
});

describe('deriveMaxChanges', () => {
  it('reports the net change from the value before the program to the last value in it', () => {
    const rows = [
      { exercise_name: 'Squat', weight_lbs: 320, recorded_at: '2026-10-20T12:00:00+00:00' },
      { exercise_name: 'Squat', weight_lbs: 310, recorded_at: '2026-10-10T12:00:00+00:00' },
    ];
    expect(deriveMaxChanges(rows, [{ exercise_name: 'Squat', weight_lbs: 300 }])).toEqual([{ lift: 'Squat', from: 300, to: 320 }]);
  });

  it('tolerates missing lists', () => {
    expect(deriveMaxChanges(undefined, undefined)).toEqual([]);
  });
});

describe('programReviewRange and programDateBounds', () => {
  it('stops at the current week for a running program and covers all of an ended one', () => {
    expect(programReviewRange({ startWeek: 5, weekCount: 4, actualCurrentWeek: 7 })).toEqual({ fromWeek: 5, toWeek: 7, scope: 'so_far' });
    expect(programReviewRange({ startWeek: 5, weekCount: 4, actualCurrentWeek: 8 })).toEqual({ fromWeek: 5, toWeek: 8, scope: 'so_far' });
    expect(programReviewRange({ startWeek: 5, weekCount: 4, actualCurrentWeek: 9 })).toEqual({ fromWeek: 5, toWeek: 8, scope: 'complete' });
    expect(programReviewRange({ startWeek: 5, weekCount: 4, actualCurrentWeek: 2 }).toWeek).toBe(5);
  });

  it('bounds the max history from the first Monday to the last instant of the last Sunday', () => {
    const { fromDate, toDate } = programDateBounds(START, 1, 4);
    const from = new Date(fromDate);
    const to = new Date(toDate);
    expect([from.getDay(), from.getHours(), from.getMinutes(), from.getDate(), from.getMonth()]).toEqual([1, 0, 0, 5, 9]);
    expect([to.getDay(), to.getHours(), to.getMinutes(), to.getDate(), to.getMonth()]).toEqual([0, 23, 59, 1, 10]);
  });

  it('gives up on an unusable start date or range', () => {
    expect(programDateBounds('', 1, 4)).toBeNull();
    expect(programDateBounds('not a date', 1, 4)).toBeNull();
    expect(programDateBounds(START, 4, 1)).toBeNull();
    expect(programDateBounds(START, 0, 1)).toBeNull();
  });
});

describe('reviewReadArgs', () => {
  // The review sheet and the next-program builder read the same rows for one program.
  it('is the weeks the review covers and the dates they span', () => {
    const done = reviewReadArgs({ cycle: cycle(), programStartDate: START, actualCurrentWeek: 6 });
    expect(done).toEqual({ fromWeek: 1, toWeek: 4, ...programDateBounds(START, 1, 4) });
    const running = reviewReadArgs({ cycle: cycle(), programStartDate: START, actualCurrentWeek: 2 });
    expect(running).toEqual({ fromWeek: 1, toWeek: 2, ...programDateBounds(START, 1, 2) });
    expect(done.fromDate).toEqual(expect.any(String));
  });

  it('has no dates when the program start is unknown', () => {
    expect(reviewReadArgs({ cycle: cycle(), programStartDate: null, actualCurrentWeek: 6 })).toEqual({ fromWeek: 1, toWeek: 4, fromDate: null, toDate: null });
  });
});

// Weeks planned one at a time belong to no program, but the builder still reviews them with the same
// read and model. The run of weeks stands in for a program: it is never stored and has no id.
describe('a review of a run of weeks that is not a program', () => {
  const recent = programFromWeekRange({ name: 'Your recent training', startWeek: 2, weekCount: 3 });

  it('carries only what a review reads: a name, no goal, the first week and the length', () => {
    expect(recent).toEqual({ name: 'Your recent training', goal: null, startWeek: 2, weekCount: 3 });
    expect(recent).not.toHaveProperty('id');
  });

  it('is read for exactly those weeks and the dates they span', () => {
    expect(reviewReadArgs({ cycle: recent, programStartDate: START, actualCurrentWeek: 6 })).toEqual({ fromWeek: 2, toWeek: 4, ...programDateBounds(START, 2, 4) });
  });

  it('counts only those weeks and writes the lines the prompt takes', () => {
    const model = buildProgramReview({ cycle: recent, data: fullData(), workoutProgram, programStartDate: START, actualCurrentWeek: 6 });
    expect(model.weeks.map((entry) => entry.week)).toEqual([2, 3, 4]);
    expect(model.sessions).toEqual({ planned: 9, done: 5, skipped: 2, unaccounted: 2, adherencePct: 56 });
    expect(reviewLinesFor(model).slice(0, 2)).toEqual(['Last program: Your recent training.', '5 of 9 planned sessions done, 2 skipped.']);
  });
});
