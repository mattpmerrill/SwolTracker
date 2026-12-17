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

// The brief carries a goal copied from the previous program, and the model reads the brief's goal first. When the
// start week changes which program is previous, that goal has to change with it or the DIRECTION line names a
// program the setup no longer shows.
describe('useProgramBuilder: the goal follows the previous program when the start week changes', () => {
  // Week 12 is the first week of Strength Block (6 weeks) and has a plan, so the request opens at 13. Starting
  // this week (12) is before Strength Block began, so the previous program is Old Block.
  const strength = cycle({ id: 'run', name: 'Strength Block', goal: 'Bigger squat', startWeek: 12, weekCount: 6 });
  const scenario = (overrides = {}) => open({ workoutProgram: weeks(1, 2, 3, 4, 12), cycles: [cycle(), strength], ...overrides });
  const section = (title) => {
    const prompt = model.calls[model.calls.length - 1].userPrompt;
    const from = prompt.indexOf(`## ${title}`);
    return prompt.slice(from, prompt.indexOf('\n\n## ', from));
  };
  const resend = async (view, patch) => {
    view.result.current.actions.changeRequest();
    view.result.current.actions.editBrief(patch);
    await send(view);
  };

  beforeEach(() => {
    model = scriptedLlm(undefined, { weekCount: 6 });
  });

  it('the direction line names the goal of the previous program for the chosen week, there and back', async () => {
    const view = scenario();
    expect(view.result.current.state.brief.startWeek).toBe(13);
    await send(view);
    expect(section('DIRECTION')).toContain('Same goal (Bigger squat)');

    await resend(view, { startWeek: 12 });
    expect(view.result.current.state.phase).toBe(PHASE.PREVIEW);
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Old Block', cycleId: 'old', weeks: 4 });
    expect(section('DIRECTION')).toContain('Same goal (Base)');
    expect(section('DIRECTION')).not.toContain('Bigger squat');

    await resend(view, { startWeek: 13 });
    expect(section('DIRECTION')).toContain('Same goal (Bigger squat)');
  });

  it('a goal the lifter wrote under "Change focus" is not replaced by a change of week', async () => {
    const view = scenario();
    view.result.current.actions.editBrief({ direction: 'change_focus' });
    view.result.current.actions.editBrief({ goal: 'Run a 5k' });
    await resend(view, { startWeek: 12 });
    expect(view.result.current.state.brief).toMatchObject({ direction: 'change_focus', goal: 'Run a 5k', startWeek: 12 });
    expect(section('DIRECTION')).toContain('new goal: Run a 5k');
    await resend(view, { startWeek: 13 });
    expect(section('DIRECTION')).toContain('new goal: Run a 5k');
  });

  it('a "Change focus" field the lifter has not touched still shows the previous program\'s goal, so it follows the week', () => {
    const view = scenario();
    view.result.current.actions.editBrief({ direction: 'change_focus' });
    expect(view.result.current.state.brief.goal).toBe('Bigger squat');
    view.result.current.actions.editBrief({ startWeek: 12 });
    expect(view.result.current.state.brief.goal).toBe('Base');
    view.result.current.actions.editBrief({ startWeek: 13 });
    expect(view.result.current.state.brief.goal).toBe('Bigger squat');
  });

  it('a week with no previous program at all is sent like a first program that was opened without one', async () => {
    // Only week 12 is planned, in no program: it is the previous program from week 13 and nothing from week 12.
    const toggled = open({ workoutProgram: weeks(12), cycles: [] });
    expect(named(toggled.result.current.previousProgram)).toEqual({ name: 'Your recent training', cycleId: null, weeks: 1 });
    toggled.result.current.actions.editBrief({ direction: 'change_focus' });
    toggled.result.current.actions.editBrief({ goal: 'Run a 5k' });
    toggled.result.current.actions.editBrief({ startWeek: 12 });
    expect(toggled.result.current.previousProgram).toBeNull();
    expect(toggled.result.current.state.brief).toMatchObject({ direction: 'build_on', goal: '' });

    const first = open({ workoutProgram: {}, cycles: [] });
    expect(first.result.current.previousProgram).toBeNull();
    model = scriptedLlm(undefined, { weekCount: 3 });
    await send(toggled);
    const sent = section('DIRECTION');
    model = scriptedLlm(undefined, { weekCount: 4 });
    await send(first);
    // A first program is told it is one, with the goals of the profile, and nothing to build on.
    expect(section('DIRECTION')).toBe(sent);
    expect(sent).toContain('FIRST PROGRAM.');
    expect(sent).toContain('Goal: Strength');
    expect(sent).not.toContain('BUILD ON');
    expect(section('PREVIOUS PROGRAM')).toContain('None.');
  });

  it('the goal comes back with the previous program when the first-program week is left again', async () => {
    const view = open({ workoutProgram: weeks(12), cycles: [] });
    view.result.current.actions.editBrief({ startWeek: 12 });
    view.result.current.actions.editBrief({ startWeek: 13 });
    expect(named(view.result.current.previousProgram)).toEqual({ name: 'Your recent training', cycleId: null, weeks: 1 });
    expect(view.result.current.state.brief.goal).toBe('');
  });
});

describe('useProgramBuilder: first-program mode', () => {
  const firstProgramProps = { entry: { startWeek: 3, weekCount: 4, firstProgram: true }, workoutProgram: {}, cycles: [], actualCurrentWeek: 3, todayDayName: 'Monday' };

  it('opens on 4 weeks, with nothing to follow, and says it is a first program', () => {
    const view = open(firstProgramProps);
    expect(view.result.current.firstProgram).toBe(true);
    expect(view.result.current.previousProgram).toBeNull();
    expect(view.result.current.state.brief).toMatchObject({ weekCount: 4, direction: 'build_on', goal: '' });
  });

  it('keeps the builder\'s own start rule: this week on a Monday with nothing planned, next week late in the week', () => {
    expect(open(firstProgramProps).result.current.state.brief.startWeek).toBe(3);
    expect(open({ ...firstProgramProps, todayDayName: 'Friday' }).result.current.state.brief.startWeek).toBe(4);
  });

  it('sends the model no BUILD ON text and no previous program, for the outline and for every week', async () => {
    const view = open(firstProgramProps);
    model = scriptedLlm(undefined, { weekCount: 4 });
    await send(view);
    expect(view.result.current.state.phase).toBe(PHASE.PREVIEW);
    const prompts = model.calls.map((call) => call.userPrompt);
    expect(prompts.length).toBeGreaterThanOrEqual(5);
    for (const prompt of prompts) {
      expect(prompt).toContain('FIRST PROGRAM.');
      expect(prompt).not.toContain('BUILD ON');
    }
  });

  it('is not first-program mode for any other entry', () => {
    expect(open().result.current.firstProgram).toBe(false);
  });
});
