import { describe, expect, it } from 'vitest';
import { dayBodyKind, noWorkoutView } from './workoutEmptyState';

describe('dayBodyKind', () => {
  const week = { Monday: { focus: 'Push', exercises: [{ name: 'Bench' }] }, Tuesday: { focus: 'Rest Day', exercises: [] } };

  it('is "none" when the week is not programmed at all', () => {
    expect(dayBodyKind({ hasWorkoutProgrammed: false, todayWorkout: undefined })).toBe('none');
  });

  it('is "workout" for a day with a workout', () => {
    expect(dayBodyKind({ hasWorkoutProgrammed: true, todayWorkout: week.Monday })).toBe('workout');
  });

  it('is "rest" for a day marked Rest Day', () => {
    expect(dayBodyKind({ hasWorkoutProgrammed: true, todayWorkout: week.Tuesday })).toBe('rest');
  });

  it('is "rest" for a day missing from a saved week (generated weeks list only training days)', () => {
    expect(dayBodyKind({ hasWorkoutProgrammed: true, todayWorkout: week.Wednesday })).toBe('rest');
    expect(dayBodyKind({ hasWorkoutProgrammed: true, todayWorkout: null })).toBe('rest');
  });
});

describe('noWorkoutView', () => {
  it('first program: an owner with no program at all gets first-program wording and one button', () => {
    const view = noWorkoutView({ groupRole: 'leader', hasAnyProgram: false, isViewingCurrentWeek: true });
    expect(view.variant).toBe('first-program');
    expect(view.heading).toBe('Build your first program');
    expect(view.primaryAction).toBe('plan-program');
    expect(view.primaryLabel).toBe('Build my first program');
    expect(view.showBackToCurrent).toBe(false);
    expect(view.showTip).toBe(false);
  });

  it('never says the lifter is making progress, never points at "the AI Coach", never shows a tip', () => {
    for (const input of [
      { groupRole: null, hasAnyProgram: false, isViewingCurrentWeek: true },
      { groupRole: null, hasAnyProgram: true, isViewingCurrentWeek: false },
      { groupRole: 'member', hasAnyProgram: true, isViewingCurrentWeek: false },
    ]) {
      const view = noWorkoutView({ ...input, groupLeaderName: 'Sam', weekRange: 'Dec 1 - Dec 7' });
      const text = JSON.stringify(view);
      expect(text).not.toMatch(/progress so far/i);
      expect(text).not.toMatch(/AI Coach/);
      expect(view.showTip).toBe(false);
    }
  });

  it('an owner who has other weeks is offered a one-week plan for this week', () => {
    const view = noWorkoutView({ groupRole: null, hasAnyProgram: true, isViewingCurrentWeek: false, weekRange: 'Dec 1 - Dec 7' });
    expect(view.variant).toBe('plan-week');
    expect(view.primaryAction).toBe('plan-week');
    expect(view.primaryLabel).toBe('Plan this week');
    expect(view.body).toContain('Dec 1 - Dec 7');
    expect(view.showBackToCurrent).toBe(true);
  });

  it('hides Back to Current Week when already on the current week', () => {
    expect(noWorkoutView({ groupRole: null, hasAnyProgram: true, isViewingCurrentWeek: true }).showBackToCurrent).toBe(false);
    expect(noWorkoutView({ groupRole: 'member', hasAnyProgram: true, isViewingCurrentWeek: true }).showBackToCurrent).toBe(false);
  });

  it('a group member keeps the leader wording and has no program action, even with no program', () => {
    const view = noWorkoutView({ groupRole: 'member', hasAnyProgram: false, isViewingCurrentWeek: false, groupLeaderName: 'Sam', weekRange: 'Dec 1 - Dec 7' });
    expect(view.variant).toBe('member');
    expect(view.body).toContain('Waiting for Sam to plan it.');
    expect(view.primaryAction).toBeNull();
    expect(view.showBackToCurrent).toBe(true);
  });
});
