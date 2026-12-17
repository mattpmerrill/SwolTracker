import { describe, it, expect } from 'vitest';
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
      data: { id: 'p1', gym_id: 'g1', week_number: 1, ai_generated: true },
      error: null,
    });
    const repo = createProgramsRepo(sb);
    const saved = await repo.saveWorkoutProgram('g1', 1, { days: [] }, 'u1', true, 'notes');
    expect(saved?.id).toBe('p1');
    expect(saved?.ai_generated).toBe(true);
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
});
