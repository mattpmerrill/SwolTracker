import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';
import { makeWeek, scriptedLlm } from '../test/programFixtures';
import { PHASE } from '../lib/programBuilderState';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const mocks = vi.hoisted(() => ({
  db: { getLlmProvider: vi.fn(), getTrainingInsightsBundle: vi.fn(), getProgramReviewData: vi.fn() },
  generateWithLlm: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({ db: mocks.db }));
vi.mock('../lib/llm', () => ({ generateWithLlm: mocks.generateWithLlm }));
vi.mock('../lib/errorService', async (importOriginal) => ({ ...(await importOriginal()), logError: mocks.logError }));

import { useProgramBuilder } from './useProgramBuilder';

// The wiring the pure functions cannot show: which week the previous program is resolved against, and what the
// model is then told. The setup screen reads `previousProgram`; the model reads the PREVIOUS PROGRAM block.

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const cycle = (overrides = {}) => ({
  id: 'old', gymId: 'g1', name: 'Old Block', goal: 'Base', startWeek: 1, weekCount: 4,
  source: 'app', createdBy: null, createdAt: null, reviewedAt: null, ...overrides,
});
const PROFILE = { id: 'u1', name: 'Zelda Quill', fitness_goals: ['strength'], workout_days: ['Monday', 'Wednesday', 'Friday'] };
// makeWeek(step) differs per step, so a week can be told apart by what the prompt says about it.
const weeks = (...numbers) => Object.fromEntries(numbers.map((week) => [week, makeWeek(week)]));
const REVIEW_DATA = (weekNumbers) => ({
  weeks: weekNumbers.map((week) => ({ week_number: week, completed_days: ['Monday'], missed_days: [], sets: [] })),
  maxes: {}, maxRows: [], baselineMaxRows: [], blockScores: [], truncated: false,
});

let model;
const open = (overrides = {}) => {
  const props = {
    entry: { startWeek: 12 },
    userId: 'u1',
    gymId: 'g1',
    profile: PROFILE,
    profiles: { u1: { ...PROFILE, maxes: { 'Bench Press': 187, 'Back Squat': 243 } } },
    equipment: ['Barbell'],
    workoutProgram: weeks(1, 2, 3, 4, 12),
    cycles: [cycle()],
    actualCurrentWeek: 12,
    programStartDate: '2026-10-05',
    todayDayName: 'Monday',
    setWorkoutProgram: vi.fn(),
    applyProgramCycles: vi.fn(),
    setCurrentWeek: vi.fn(),
    setCurrentDay: vi.fn(),
    toast: { success: vi.fn() },
    ...overrides,
  };
  return renderHook(() => useProgramBuilder(props));
};
const named = (previous) => (previous ? { name: previous.name, cycleId: previous.cycleId, weeks: previous.weeks.length } : null);
// What the model reads about the previous program in the request that was sent last.
const previousBlock = () => {
  const prompt = model.calls[model.calls.length - 1].userPrompt;
  return prompt.slice(prompt.indexOf('## PREVIOUS PROGRAM'), prompt.indexOf('## ', prompt.indexOf('## PREVIOUS PROGRAM') + 3));
};
const send = async (view) => {
  await flush();
  await view.result.current.actions.start();
};

beforeEach(() => {
  vi.clearAllMocks();
  // One loose week as the previous program makes a request of the shortest real length, 3 weeks.
  model = scriptedLlm(undefined, { weekCount: 3 });
  mocks.db.getLlmProvider.mockResolvedValue('openrouter');
  mocks.db.getTrainingInsightsBundle.mockResolvedValue({ history: { summary: 'ok' }, overload: { recommendations: [] } });
  mocks.db.getProgramReviewData.mockImplementation(async (_user, _gym, { fromWeek, toWeek }) => REVIEW_DATA(Array.from({ length: toWeek - fromWeek + 1 }, (_, i) => fromWeek + i)));
  mocks.generateWithLlm.mockImplementation(async (_provider, systemPrompt, userPrompt, requestType) => model(requestType, systemPrompt, userPrompt));
});

describe('useProgramBuilder: the previous program follows the week the new program starts', () => {
  it('one loose week, now, after a program that ended: the default start is next week, so that week is the previous program', async () => {
    // The current week has training, so the request starts at week 13 and week 12 is what the lifter trained last.
    const view = open();
    expect(view.result.current.state.brief.startWeek).toBe(13);
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Your recent training', cycleId: null, weeks: 1 });
    await send(view);
    expect(previousBlock()).toContain('Your recent training, 1 week');
    expect(previousBlock()).not.toContain('Old Block');
  });

  it('reviews the weeks the previous program covers, not the ones before the entry week', async () => {
    const view = open({ entry: { startWeek: 12 }, workoutProgram: weeks(8, 9, 10, 11, 12), cycles: [] });
    await flush();
    expect(view.result.current.state.brief.startWeek).toBe(13);
    expect(mocks.db.getProgramReviewData).toHaveBeenCalledTimes(1);
    expect(mocks.db.getProgramReviewData.mock.calls[0][2]).toMatchObject({ fromWeek: 9, toWeek: 12 });
  });

  it('loose weeks 8 to 12 with week 12 current and a start at 13: weeks 9 to 12, not 8 to 11', async () => {
    const view = open({ workoutProgram: weeks(8, 9, 10, 11, 12), cycles: [] });
    expect(view.result.current.previousProgram.weeks).toEqual([makeWeek(9), makeWeek(10), makeWeek(11), makeWeek(12)]);
    expect(view.result.current.previousProgram.range).toEqual({ startWeek: 9, weekCount: 4 });
  });

  it('starting this week resolves against the current week: week 12 is the one being replaced, not history', async () => {
    const view = open({ workoutProgram: weeks(8, 9, 10, 11, 12), cycles: [] });
    view.result.current.actions.editBrief({ startWeek: 12 });
    expect(view.result.current.state.brief.startWeek).toBe(12);
    expect(view.result.current.previousProgram.weeks).toEqual([makeWeek(8), makeWeek(9), makeWeek(10), makeWeek(11)]);
  });

  it('what the model is told follows the choice made on the setup screen, both ways', async () => {
    const view = open();
    const { actions } = view.result.current;
    actions.editBrief({ startWeek: 12 }); // This week
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Old Block', cycleId: 'old', weeks: 4 });
    await send(view);
    expect(view.result.current.state.phase).toBe(PHASE.PREVIEW);
    expect(previousBlock()).toContain('Old Block, 4 weeks, goal: Base');

    view.result.current.actions.changeRequest();
    view.result.current.actions.editBrief({ startWeek: 13 }); // Next week
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Your recent training', cycleId: null, weeks: 1 });
    await send(view);
    expect(previousBlock()).toContain('Your recent training, 1 week');
    expect(view.result.current.state.phase).toBe(PHASE.PREVIEW);
  });

  it('an entry that points at a later week has no choice and resolves against that week', () => {
    const view = open({ entry: { startWeek: 14 }, workoutProgram: weeks(1, 2, 3, 4, 12, 13), cycles: [] });
    expect(view.result.current.startChoice).toBeNull();
    expect(view.result.current.previousProgram.weeks).toEqual([makeWeek(3), makeWeek(4), makeWeek(12), makeWeek(13)]);
  });

  it('a program the entry names stays the previous program whichever week is chosen, and gets its own review', async () => {
    const ended = cycle({ startWeek: 8, weekCount: 4 });
    const view = open({ entry: { startWeek: 12, cycle: ended }, workoutProgram: weeks(8, 9, 10, 11, 12), cycles: [ended] });
    await flush();
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Old Block', cycleId: 'old', weeks: 4 });
    view.result.current.actions.editBrief({ startWeek: 12 });
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Old Block', cycleId: 'old', weeks: 4 });
    expect(mocks.db.getProgramReviewData.mock.calls[0][2]).toMatchObject({ fromWeek: 8, toWeek: 11 });
  });

  it('inside a running program, the model is told that program\'s name and goal, for either week', async () => {
    // Week 9 is the current week, in "Strength Block" (weeks 5 to 10) and trained, so the request starts at 10.
    const running = cycle({ id: 'run', name: 'Strength Block', goal: 'Bigger squat', startWeek: 5, weekCount: 6 });
    const view = open({ entry: { startWeek: 9 }, actualCurrentWeek: 9, workoutProgram: weeks(5, 6, 7, 8, 9, 10), cycles: [running] });
    expect(view.result.current.state.brief.startWeek).toBe(10);
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Strength Block', cycleId: 'run', weeks: 5 });
    await send(view);
    expect(previousBlock()).toContain('Strength Block, 5 weeks, goal: Bigger squat');
    // It is a program, not weeks in none: no review of a range is read for it.
    expect(mocks.db.getProgramReviewData).not.toHaveBeenCalled();

    view.result.current.actions.changeRequest();
    view.result.current.actions.editBrief({ startWeek: 9 });
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Strength Block', cycleId: 'run', weeks: 4 });
    await send(view);
    expect(previousBlock()).toContain('Strength Block, 4 weeks, goal: Bigger squat');
  });

  it('a review that came with the entry is used as it is, and nothing is read', async () => {
    const review = { programName: 'Old Block', goal: 'Base', sessions: { planned: 16, done: 11, skipped: 0 }, lifts: [], skippedDay: null };
    const view = open({ entry: { startWeek: 12, review }, cycles: [] });
    await flush();
    expect(mocks.db.getProgramReviewData).not.toHaveBeenCalled();
    expect(view.result.current.state.review.status).toBe('none');
  });
});
