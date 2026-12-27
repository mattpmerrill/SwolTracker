import { describe, it, expect, vi } from 'vitest';
import { createProgramsRepo } from './programs';
import { createMockSupabase } from '../../test/mockSupabase';

describe('programsRepo', () => {
  it('getAllWorkoutPrograms groups rows by week_number', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_programs', 'list', {
      data: [
        { week_number: 1, program_data: { days: ['Push'] } },
        { week_number: 2, program_data: { days: ['Pull'] } },
      ],
      error: null,
    });
    const repo = createProgramsRepo(sb);
    const programs = await repo.getAllWorkoutPrograms('g1');
    expect(programs).toEqual({ 1: { days: ['Push'] }, 2: { days: ['Pull'] } });
  });

  it('getAllWorkoutPrograms reads only the two columns it uses', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_programs', 'list', { data: [], error: null });
    await createProgramsRepo(sb).getAllWorkoutPrograms('g1');
    const select = sb.calls.find(([table, name]) => table === 'workout_programs' && name === 'select');
    expect(select[2]).toEqual(['week_number, program_data']);
  });

  it('saveWorkoutProgram upserts and returns the row', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_programs', 'single', {
      data: { id: 'p1', week_number: 1 },
      error: null,
    });
    const repo = createProgramsRepo(sb);
    const saved = await repo.saveWorkoutProgram('g1', 1, { days: [] }, 'u1', true);
    expect(saved?.id).toBe('p1');
  });

  it('saveWorkoutProgram neither asks for the private notes back nor wipes them (054)', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_programs', 'single', { data: { id: 'p1' }, error: null });
    await createProgramsRepo(sb).saveWorkoutProgram('g1', 3, { Monday: {} }, 'u1');
    const args = (name) => sb.calls.find(([table, method]) => table === 'workout_programs' && method === name)[2];
    expect(args('select')).toEqual(['id, week_number']);
    expect(args('upsert')[0]).not.toHaveProperty('ai_notes');
  });

  it('hasProgramWeeks is true when a week exists, false when none, null when the read failed', async () => {
    const sb = createMockSupabase();
    const repo = createProgramsRepo(sb);
    sb.respond('workout_programs', 'list', { data: [{ week_number: 3 }], error: null });
    expect(await repo.hasProgramWeeks('g1')).toBe(true);
    sb.respond('workout_programs', 'list', { data: [], error: null });
    expect(await repo.hasProgramWeeks('g1')).toBe(false);
    sb.respond('workout_programs', 'list', { data: null, error: { message: 'network' } });
    expect(await repo.hasProgramWeeks('g1')).toBeNull();
    expect(await createProgramsRepo(null).hasProgramWeeks('g1')).toBeNull();
    expect(await repo.hasProgramWeeks(null)).toBeNull();
  });

  it('saveWorkoutProgram upserts on (gym_id, week_number), which needs the owner UPDATE policy (047)', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_programs', 'single', { data: { id: 'p1' }, error: null });
    await createProgramsRepo(sb).saveWorkoutProgram('g1', 3, { Monday: {} }, 'u1');
    const upsert = sb.calls.find(([table, name]) => table === 'workout_programs' && name === 'upsert');
    expect(upsert[2][1]).toEqual({ onConflict: 'gym_id,week_number' });
    expect(upsert[2][0]).toMatchObject({ gym_id: 'g1', week_number: 3, created_by: 'u1', ai_generated: false });
  });

  it('saveWorkoutProgram returns null and logs when the database refuses the write', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sb = createMockSupabase();
    sb.respond('workout_programs', 'single', {
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const saved = await createProgramsRepo(sb).saveWorkoutProgram('g1', 1, {}, 'u1');
    expect(saved).toBeNull();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('saveWorkoutProgram returns null without a client', async () => {
    expect(await createProgramsRepo(null).saveWorkoutProgram('g1', 1, {}, 'u1')).toBeNull();
  });
});
