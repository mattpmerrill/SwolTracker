import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

vi.mock('../lib/supabase', () => ({
  db: {
    saveWorkoutProgram: vi.fn(),
    updateMax: vi.fn(),
    deleteMax: vi.fn(),
    logError: vi.fn(async () => 'err-1'),
  },
}));

import { db } from '../lib/supabase';
import { useMaxesActions } from './useMaxesActions';

const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };
const program = {
  2: {
    Monday: { focus: 'Lower', exercises: [{ name: 'Back Squat' }, { name: 'Lunge' }] },
    Tuesday: { focus: 'Rest Day', exercises: [] },
  },
};
const alternative = { name: 'Front Squat' };

// useMaxesActions holds no React state of its own; it mutates the state its caller owns, faked here.
function setup(overrides = {}) {
  const state = { program, profiles: { u1: { maxes: { 'Back Squat': 300 } } } };
  const setWorkoutProgram = vi.fn((update) => {
    state.program = typeof update === 'function' ? update(state.program) : update;
  });
  const setProfiles = vi.fn();
  const props = {
    currentUser: 'u1',
    profiles: state.profiles,
    setProfiles,
    workoutProgram: state.program,
    setWorkoutProgram,
    currentWeek: 2,
    currentDay: 'Monday',
    gymId: 'g1',
    clearSwap: vi.fn(),
    toast,
    setEditingMax: vi.fn(),
    setNewLiftName: vi.fn(),
    setNewLiftWeight: vi.fn(),
    setShowAddLift: vi.fn(),
    setActiveTab: vi.fn(),
    ...overrides,
  };
  return { state, props, actions: renderHook(() => useMaxesActions(props)).result.current };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useMaxesActions.openQuickAddMax', () => {
  it('opens the add-lift modal in place: it does not switch tabs mid-workout', () => {
    const { props, actions } = setup();

    actions.openQuickAddMax('Overhead Press');

    expect(props.setNewLiftName).toHaveBeenCalledWith('Overhead Press');
    expect(props.setNewLiftWeight).toHaveBeenCalledWith('');
    expect(props.setShowAddLift).toHaveBeenCalledWith(true);
    expect(props.setActiveTab).not.toHaveBeenCalled();
  });

  it('pre-fills the name of the matching recorded lift', () => {
    const { props, actions } = setup();

    actions.openQuickAddMax('Back Squat');

    expect(props.setNewLiftName).toHaveBeenCalledWith('Back Squat');
  });
});

describe('useMaxesActions.acceptSwap', () => {
  it('saves the swapped week for the gym, clears the swap and confirms', async () => {
    db.saveWorkoutProgram.mockResolvedValue({ id: 'p1' });
    const { state, props, actions } = setup();

    await actions.acceptSwap(0, alternative);

    const [gymId, week, saved, userId, aiGenerated] = db.saveWorkoutProgram.mock.calls[0];
    expect([gymId, week, userId, aiGenerated]).toEqual(['g1', 2, 'u1', false]);
    expect(saved.Monday.exercises[0]).toEqual(alternative);
    expect(saved.Tuesday).toEqual(program[2].Tuesday);
    expect(state.program[2].Monday.exercises[0]).toEqual(alternative);
    expect(props.clearSwap).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Swapped to Front Squat');
  });

  it('rolls the screen back, logs the failure and tells the lifter when the save is refused', async () => {
    // saveWorkoutProgram returns null on any database error (for example RLS refusing an update).
    db.saveWorkoutProgram.mockResolvedValue(null);
    const { state, props, actions } = setup();

    await actions.acceptSwap(0, alternative);

    expect(state.program).toBe(program);
    expect(props.clearSwap).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Could not save that swap. Try again.');
    const [category, message, , userId, component, operation] = db.logError.mock.calls[0];
    expect([category, message, userId, component, operation]).toEqual([
      'database', 'Failed to persist exercise swap', 'u1', 'useMaxesActions.js', 'acceptSwap',
    ]);
  });

  it('does not write when there is no gym yet, and keeps the swap on screen', async () => {
    const { state, actions } = setup({ gymId: null });

    await actions.acceptSwap(1, alternative);

    expect(db.saveWorkoutProgram).not.toHaveBeenCalled();
    expect(state.program[2].Monday.exercises[1]).toEqual(alternative);
  });
});
