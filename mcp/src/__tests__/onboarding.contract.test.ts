import { describe, it, expect } from 'vitest';
import { createOnboardingTools } from '../tools/onboarding.js';
import { createMcpMockSupabase } from './mockSupabase.js';

const fullProfile = {
  display_name: 'Matt',
  gender: 'male',
  age: 35,
  weight_lbs: 180,
  fitness_goals: ['strength'],
  workout_days: ['Monday', 'Wednesday', 'Friday'],
  workout_duration: '1 hour',
  workout_location: 'home',
  program_start_date: '2026-04-21',
  onboarding_completed: false,
  onboarding_completed_at: null,
};

describe('MCP onboarding contract', () => {
  describe('get_onboarding_status', () => {
    it('returns ready_to_complete when all required fields are set and equipment present', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }, { name: 'Dumbbells' }], error: null });

      const tools = createOnboardingTools(sb, 'u1');
      const result = await tools.get_onboarding_status();

      expect(result.success).toBe(true);
      const data = result.data as any;
      expect(data.onboarding_completed).toBe(false);
      expect(data.missing_fields).toEqual([]);
      expect(data.ready_to_complete).toBe(true);
      expect(data.equipment).toEqual(['Barbell', 'Dumbbells']);
    });

    it('surfaces missing required fields', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', {
        data: { ...fullProfile, gender: null, age: null, fitness_goals: [] },
        error: null,
      });
      sb.respond('gym_equipment.list', { data: [], error: null });

      const tools = createOnboardingTools(sb, 'u1');
      const result = await tools.get_onboarding_status();

      expect(result.success).toBe(true);
      const data = result.data as any;
      expect(data.missing_fields).toEqual(expect.arrayContaining(['gender', 'age', 'fitness_goals']));
      expect(data.ready_to_complete).toBe(false);
    });

    it('reports completed profile when onboarding_completed is true', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', {
        data: { ...fullProfile, onboarding_completed: true, onboarding_completed_at: '2026-04-01T00:00:00Z' },
        error: null,
      });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }], error: null });

      const tools = createOnboardingTools(sb, 'u1');
      const result = await tools.get_onboarding_status();

      expect(result.success).toBe(true);
      const data = result.data as any;
      expect(data.onboarding_completed).toBe(true);
      expect(data.ready_to_complete).toBe(false);
      expect(result.message).toContain('already complete');
    });
  });

  describe('next_step and has_program', () => {
    const programRow = [{ week_number: 1 }];
    const memberGym = [{ gym_id: 'g1', role: 'owner', gyms: { id: 'g1', name: 'Home' } }];

    function setup(opts: { profile?: object; program?: object[]; leaderGym?: string | null }) {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: opts.profile ?? fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }], error: null });
      sb.respond('gym_members.list', { data: memberGym, error: null });
      sb.respond('workout_programs.list', { data: opts.program ?? [], error: null });
      sb.respond('rpc.get_leader_gym_id', { data: opts.leaderGym ?? null, error: null });
      sb.respond('rpc.complete_onboarding', { data: true, error: null });
      return sb;
    }

    it('says finish_profile while onboarding is incomplete, whatever else is true', async () => {
      const sb = setup({ profile: { ...fullProfile, age: null }, program: programRow });
      const result = await createOnboardingTools(sb, 'u1').get_onboarding_status();
      const data = result.data as any;
      expect(data.next_step).toBe('finish_profile');
      expect(data.has_program).toBe(true);
      expect(typeof data.next_step_hint).toBe('string');
    });

    it('says build_first_program when onboarding is done and no program week exists', async () => {
      const sb = setup({ profile: { ...fullProfile, onboarding_completed: true } });
      const data = (await createOnboardingTools(sb, 'u1').get_onboarding_status()).data as any;
      expect(data.has_program).toBe(false);
      expect(data.next_step).toBe('build_first_program');
      expect(data.next_step_hint).toMatch(/set_program_cycle/);
      expect(data.next_step_hint).toMatch(/pounds|lbs/i);
    });

    it('says none when onboarding is done and a program exists', async () => {
      const sb = setup({ profile: { ...fullProfile, onboarding_completed: true }, program: programRow });
      const data = (await createOnboardingTools(sb, 'u1').get_onboarding_status()).data as any;
      expect(data.has_program).toBe(true);
      expect(data.next_step).toBe('none');
    });

    it("looks for the program in the leader's gym for a group member", async () => {
      const sb = setup({ profile: { ...fullProfile, onboarding_completed: true }, program: programRow, leaderGym: 'leader-gym' });
      await createOnboardingTools(sb, 'u1').get_onboarding_status();
      const gymFilters = sb.calls.filter(([t, op, a]) => t === 'workout_programs' && op === 'eq' && a[0] === 'gym_id');
      expect(gymFilters.map(([, , a]) => a[1])).toEqual(['leader-gym']);
    });

    it("looks in the primary gym when the user follows nobody", async () => {
      const sb = setup({ profile: { ...fullProfile, onboarding_completed: true } });
      await createOnboardingTools(sb, 'u1').get_onboarding_status();
      const gymFilters = sb.calls.filter(([t, op, a]) => t === 'workout_programs' && op === 'eq' && a[0] === 'gym_id');
      expect(gymFilters.map(([, , a]) => a[1])).toEqual(['g1']);
    });

    it('reports a failed program lookup instead of guessing', async () => {
      const sb = setup({ profile: { ...fullProfile, onboarding_completed: true } });
      sb.respond('workout_programs.list', { data: null, error: { message: 'boom' } });
      const result = await createOnboardingTools(sb, 'u1').get_onboarding_status();
      expect(result.success).toBe(false);
      expect(result.message).toContain('boom');
    });

    it('complete_onboarding carries next_step: build_first_program without a program, none with one', async () => {
      const noProgram = setup({});
      const a = (await createOnboardingTools(noProgram, 'u1').complete_onboarding({})).data as any;
      expect(a.next_step).toBe('build_first_program');
      expect(a.has_program).toBe(false);
      expect(a.next_step_hint).toMatch(/set_program_cycle/);

      const withProgram = setup({ program: programRow });
      const b = (await createOnboardingTools(withProgram, 'u1').complete_onboarding({})).data as any;
      expect(b.next_step).toBe('none');
      expect(b.has_program).toBe(true);
    });
  });

  describe('strict enums and constraint errors', () => {
    it('rejects a gender or location the database would refuse, before writing', async () => {
      const sb = createMcpMockSupabase();
      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.update_profile({ gender: 'non-binary' })).rejects.toThrow(/gender must be one of male, female, other/);
      await expect(tools.update_profile({ workout_location: 'outdoor' })).rejects.toThrow(/workout_location must be one of home, gym/);
      await expect(tools.complete_onboarding({ gender: 'x' })).rejects.toThrow(/gender must be one of/);
      expect(sb.calls.some(([, op]) => op === 'update')).toBe(false);
    });

    it('turns a CHECK violation from the database into a plain message naming the allowed values', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', {
        data: null,
        error: { code: '23514', message: 'new row for relation "profiles" violates check constraint "profiles_gender_check"' },
      });
      const result = await createOnboardingTools(sb, 'u1').update_profile({ age: 30 });
      expect(result.success).toBe(false);
      expect(result.message).toMatch(/gender must be one of male, female, other/);
      expect(result.message).not.toMatch(/violates check constraint/);
    });

    it('does the same when the complete_onboarding RPC trips a CHECK', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }], error: null });
      sb.respond('rpc.complete_onboarding', {
        data: null,
        error: { code: '23514', message: 'new row for relation "profiles" violates check constraint "profiles_workout_location_check"' },
      });
      const result = await createOnboardingTools(sb, 'u1').complete_onboarding({});
      expect(result.success).toBe(false);
      expect(result.message).toMatch(/workout_location must be one of home, gym/);
    });

    it('leaves other database errors untouched', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: null, error: { code: '42501', message: 'permission denied' } });
      const result = await createOnboardingTools(sb, 'u1').update_profile({ age: 30 });
      expect(result.message).toContain('permission denied');
    });
  });

  describe('update_profile', () => {
    it('writes only provided fields and returns the updated_fields list', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: { ...fullProfile, age: 36, weight_lbs: 185 }, error: null });

      const tools = createOnboardingTools(sb, 'u1');
      const result = await tools.update_profile({ age: 36, weight_lbs: 185 });

      expect(result.success).toBe(true);
      const data = result.data as any;
      expect(data.updated_fields).toEqual(['age', 'weight_lbs']);

      const updateCall = sb.calls.find(([, op]) => op === 'update');
      expect(updateCall).toBeDefined();
      const updatePayload = updateCall?.[2]?.[0];
      expect(updatePayload.age).toBe(36);
      expect(updatePayload.weight_lbs).toBe(185);
      expect(updatePayload.display_name).toBeUndefined();
      expect(updatePayload.updated_at).toBeDefined();
    });

    it('rejects invalid age', async () => {
      const sb = createMcpMockSupabase();
      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.update_profile({ age: -1 })).rejects.toThrow(/age/);
      await expect(tools.update_profile({ age: 200 })).rejects.toThrow(/age/);
    });

    it('rejects empty arrays for list fields', async () => {
      const sb = createMcpMockSupabase();
      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.update_profile({ fitness_goals: [] })).rejects.toThrow(/fitness_goals/);
      await expect(tools.update_profile({ workout_days: [] })).rejects.toThrow(/workout_days/);
    });

    it('rejects program_start_date: the start date is write-once and never applied here', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.update_profile({ program_start_date: '2026-05-04' })).rejects.toThrow(
        /program_start_date can't be changed/
      );
      await expect(tools.update_profile({ program_start_date: 'tomorrow' })).rejects.toThrow(
        /program_start_date can't be changed/
      );
      // Even alongside valid fields, nothing is written.
      await expect(
        tools.update_profile({ age: 36, program_start_date: '2026-05-04' })
      ).rejects.toThrow(/program_start_date can't be changed/);
      expect(sb.calls.some(([, op]) => op === 'update')).toBe(false);
    });

    it('rejects a call with no fields at all', async () => {
      const sb = createMcpMockSupabase();
      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.update_profile({})).rejects.toThrow(/at least one field/);
    });

    it('trims string fields before writing', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      const tools = createOnboardingTools(sb, 'u1');

      await tools.update_profile({ display_name: '  Matt  ', workout_location: ' home ' });
      const updateCall = sb.calls.find(([, op]) => op === 'update');
      const payload = updateCall?.[2]?.[0];
      expect(payload.display_name).toBe('Matt');
      expect(payload.workout_location).toBe('home');
    });
  });

  describe('complete_onboarding', () => {
    it('merges partial params with existing profile and calls the RPC', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }, { name: 'Bench' }], error: null });
      sb.respond('rpc.complete_onboarding', { data: true, error: null });

      const tools = createOnboardingTools(sb, 'u1');
      const result = await tools.complete_onboarding({ weight_lbs: 190 });

      expect(result.success).toBe(true);
      const rpcCall = sb.calls.find(([t, op]) => t === 'rpc' && op === 'complete_onboarding');
      expect(rpcCall).toBeDefined();
      const args = rpcCall?.[2]?.[0];
      expect(args.p_user_id).toBe('u1');
      expect(args.p_display_name).toBe('Matt');
      expect(args.p_weight_lbs).toBe(190);
      expect(args.p_equipment).toEqual(['Barbell', 'Bench']);
      expect(args.p_program_start_date).toBe('2026-04-21');
    });

    it('throws invalid_args when required fields are missing and not provided', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', {
        data: { ...fullProfile, gender: null, age: null },
        error: null,
      });

      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.complete_onboarding({})).rejects.toThrow(/missing required fields/);
    });

    it('uses passed equipment even when gym already has equipment', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('rpc.complete_onboarding', { data: true, error: null });

      const tools = createOnboardingTools(sb, 'u1');
      const result = await tools.complete_onboarding({
        equipment: ['Dumbbells', 'Pull-Up Bar'],
      });

      expect(result.success).toBe(true);
      const rpcCall = sb.calls.find(([t, op]) => t === 'rpc' && op === 'complete_onboarding');
      expect(rpcCall?.[2]?.[0].p_equipment).toEqual(['Dumbbells', 'Pull-Up Bar']);
    });

    it('throws when no equipment configured and none passed', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [], error: null });

      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.complete_onboarding({})).rejects.toThrow(/no equipment configured/);
    });

    it('defaults program_start_date to today if neither profile nor params have one', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', {
        data: { ...fullProfile, program_start_date: null },
        error: null,
      });
      sb.respond('rpc.complete_onboarding', { data: true, error: null });

      const tools = createOnboardingTools(sb, 'u1');
      await tools.complete_onboarding({ equipment: ['Barbell'] });

      const rpcCall = sb.calls.find(([t, op]) => t === 'rpc' && op === 'complete_onboarding');
      expect(rpcCall?.[2]?.[0].p_program_start_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('does not overwrite an existing program_start_date, even if the caller passes one', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('rpc.complete_onboarding', { data: true, error: null });

      const tools = createOnboardingTools(sb, 'u1');
      await tools.complete_onboarding({ equipment: ['Barbell'], program_start_date: '2026-06-01' });

      const rpcCall = sb.calls.find(([t, op]) => t === 'rpc' && op === 'complete_onboarding');
      expect(rpcCall?.[2]?.[0].p_program_start_date).toBe('2026-04-21');
    });

    it('sets program_start_date from the caller only when the profile has none', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', {
        data: { ...fullProfile, program_start_date: null },
        error: null,
      });
      sb.respond('rpc.complete_onboarding', { data: true, error: null });

      const tools = createOnboardingTools(sb, 'u1');
      await tools.complete_onboarding({ equipment: ['Barbell'], program_start_date: '2026-06-01' });

      const rpcCall = sb.calls.find(([t, op]) => t === 'rpc' && op === 'complete_onboarding');
      expect(rpcCall?.[2]?.[0].p_program_start_date).toBe('2026-06-01');
    });

    it('rejects invalid equipment array', async () => {
      const sb = createMcpMockSupabase();
      const tools = createOnboardingTools(sb, 'u1');
      await expect(tools.complete_onboarding({ equipment: [] })).rejects.toThrow(/equipment/);
    });

    it('propagates RPC errors as a failure ToolResult', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }], error: null });
      sb.respond('rpc.complete_onboarding', { data: null, error: { message: 'permission denied' } });

      const tools = createOnboardingTools(sb, 'u1');
      const result = await tools.complete_onboarding({});
      expect(result.success).toBe(false);
      expect(result.message).toContain('permission denied');
    });

    it('emits onboarding.completed event when provided and RPC succeeds', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }, { name: 'Bench' }], error: null });
      sb.respond('rpc.complete_onboarding', { data: true, error: null });

      const emissions: Array<{ name: string; userId: string; payload: unknown }> = [];
      const events = {
        async emit(name: string, userId: string, payload: Record<string, unknown>) {
          emissions.push({ name, userId, payload });
        },
      };

      const tools = createOnboardingTools(sb, 'u1', events);
      await tools.complete_onboarding({});

      expect(emissions).toHaveLength(1);
      expect(emissions[0].name).toBe('onboarding.completed');
      expect(emissions[0].userId).toBe('u1');
      expect(emissions[0].payload).toEqual({
        display_name: 'Matt',
        equipment_count: 2,
      });
    });

    it('does not emit onboarding.completed when RPC fails', async () => {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: fullProfile, error: null });
      sb.respond('gym_equipment.list', { data: [{ name: 'Barbell' }], error: null });
      sb.respond('rpc.complete_onboarding', { data: null, error: { message: 'boom' } });

      const emissions: Array<unknown> = [];
      const events = {
        async emit(name: string) {
          emissions.push(name);
        },
      };

      const tools = createOnboardingTools(sb, 'u1', events);
      const result = await tools.complete_onboarding({});

      expect(result.success).toBe(false);
      expect(emissions).toHaveLength(0);
    });
  });
});
