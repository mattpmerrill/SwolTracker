import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({ getAllWorkoutPrograms: vi.fn(), getProgramCycles: vi.fn() }));
vi.mock('./supabase', () => ({
  db: { getAllWorkoutPrograms: mocks.getAllWorkoutPrograms, getProgramCycles: mocks.getProgramCycles },
}));

import { reloadProgram } from './reloadProgram';

beforeEach(() => {
  mocks.getAllWorkoutPrograms.mockReset();
  mocks.getProgramCycles.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('reloadProgram', () => {
  it('hands the weeks to the app and returns true', async () => {
    const setWorkoutProgram = vi.fn();
    mocks.getAllWorkoutPrograms.mockResolvedValue({ 1: {}, 2: {} });
    expect(await reloadProgram({ programGymId: 'g1', setWorkoutProgram })).toBe(true);
    expect(mocks.getAllWorkoutPrograms).toHaveBeenCalledWith('g1');
    expect(setWorkoutProgram).toHaveBeenCalledWith({ 1: {}, 2: {} });
  });

  it('never replaces the program with an empty map', async () => {
    const setWorkoutProgram = vi.fn();
    mocks.getAllWorkoutPrograms.mockResolvedValue({});
    expect(await reloadProgram({ programGymId: 'g1', setWorkoutProgram })).toBe(false);
    mocks.getAllWorkoutPrograms.mockResolvedValue(null);
    expect(await reloadProgram({ programGymId: 'g1', setWorkoutProgram })).toBe(false);
    expect(setWorkoutProgram).not.toHaveBeenCalled();
  });

  it('returns false when the read throws', async () => {
    mocks.getAllWorkoutPrograms.mockRejectedValue(new Error('boom'));
    expect(await reloadProgram({ programGymId: 'g1', setWorkoutProgram: vi.fn() })).toBe(false);
  });

  describe('program cycles', () => {
    const cycle = { id: 'c1', name: 'Block' };

    it('reads the cycles together with the weeks and applies them', async () => {
      const applyProgramCycles = vi.fn();
      mocks.getAllWorkoutPrograms.mockResolvedValue({ 1: {} });
      mocks.getProgramCycles.mockResolvedValue([cycle]);
      expect(await reloadProgram({ programGymId: 'g1', setWorkoutProgram: vi.fn(), applyProgramCycles })).toBe(true);
      expect(mocks.getProgramCycles).toHaveBeenCalledWith('g1');
      expect(applyProgramCycles).toHaveBeenCalledWith([cycle]);
    });

    it('applies an empty list: the gym really has no program', async () => {
      const applyProgramCycles = vi.fn();
      mocks.getAllWorkoutPrograms.mockResolvedValue({ 1: {} });
      mocks.getProgramCycles.mockResolvedValue([]);
      await reloadProgram({ programGymId: 'g1', setWorkoutProgram: vi.fn(), applyProgramCycles });
      expect(applyProgramCycles).toHaveBeenCalledWith([]);
    });

    it('keeps the cycles the app already has when the read fails or throws', async () => {
      const applyProgramCycles = vi.fn();
      const setWorkoutProgram = vi.fn();
      mocks.getAllWorkoutPrograms.mockResolvedValue({ 1: {} });
      mocks.getProgramCycles.mockResolvedValue(null);
      expect(await reloadProgram({ programGymId: 'g1', setWorkoutProgram, applyProgramCycles })).toBe(true);
      mocks.getProgramCycles.mockRejectedValue(new Error('network'));
      expect(await reloadProgram({ programGymId: 'g1', setWorkoutProgram, applyProgramCycles })).toBe(true);
      expect(applyProgramCycles).not.toHaveBeenCalled();
      expect(setWorkoutProgram).toHaveBeenCalledTimes(2);
    });

    it('makes no cycles request when the caller cannot apply them', async () => {
      mocks.getAllWorkoutPrograms.mockResolvedValue({ 1: {} });
      await reloadProgram({ programGymId: 'g1', setWorkoutProgram: vi.fn() });
      expect(mocks.getProgramCycles).not.toHaveBeenCalled();
    });
  });
});
