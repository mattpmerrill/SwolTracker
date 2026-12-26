import { describe, it, expect } from 'vitest';
import { isAppError } from '@bot-native/sdk';
import { z } from 'zod';
import { inferLegacyErrorCode, legacyErrorEnvelope, buildApp, SERVER_INSTRUCTIONS } from '../sdk-adapter.js';
import { createMcpMockSupabase } from './mockSupabase.js';

describe('inferLegacyErrorCode', () => {
  it('maps "not found" variants to not_found', () => {
    expect(inferLegacyErrorCode('Profile not found.')).toBe('not_found');
    expect(inferLegacyErrorCode('No gym found.')).toBe('not_found');
    expect(inferLegacyErrorCode("Record doesn't exist")).toBe('not_found');
  });

  it('maps permission vocabulary to forbidden', () => {
    expect(inferLegacyErrorCode('Permission denied')).toBe('forbidden');
    expect(inferLegacyErrorCode('Not allowed to update this record')).toBe('forbidden');
  });

  it('maps rate-limit vocabulary to rate_limited', () => {
    expect(inferLegacyErrorCode('Rate limit exceeded')).toBe('rate_limited');
    expect(inferLegacyErrorCode('Too many requests')).toBe('rate_limited');
  });

  it('maps duplicate/conflict vocabulary to conflict', () => {
    expect(inferLegacyErrorCode('Workout already logged')).toBe('conflict');
    expect(inferLegacyErrorCode('Duplicate entry')).toBe('conflict');
  });

  it('maps validation vocabulary to invalid_args', () => {
    expect(inferLegacyErrorCode('week1 and week2 must be different.')).toBe('invalid_args');
    expect(inferLegacyErrorCode('Invalid parameter')).toBe('invalid_args');
    expect(inferLegacyErrorCode('exercise_name is required')).toBe('invalid_args');
  });

  it('falls back to internal for ambiguous messages', () => {
    expect(inferLegacyErrorCode('Something went wrong')).toBe('internal');
    expect(inferLegacyErrorCode('Supabase error: connection reset')).toBe('internal');
  });
});

describe('legacyErrorEnvelope', () => {
  it('returns non-retryable for domain failures', () => {
    expect(legacyErrorEnvelope('Profile not found.').retryable).toBe(false);
    expect(legacyErrorEnvelope('Permission denied').retryable).toBe(false);
    expect(legacyErrorEnvelope('Invalid input').retryable).toBe(false);
  });

  it('returns retryable for rate_limited and internal', () => {
    expect(legacyErrorEnvelope('Rate limit exceeded').retryable).toBe(true);
    expect(legacyErrorEnvelope('Unknown error').retryable).toBe(true);
  });
});

describe('buildApp end-to-end envelope shape', () => {
  it('get_profile with missing profile throws AppError.notFound (envelope produced by SDK registerTool)', async () => {
    const sb = createMcpMockSupabase();
    const app = buildApp(sb as any);
    const tool = app.tools.find((t) => t.name === 'get_profile')!;
    await expect(
      tool.execute(
        {},
        {
          request: { identity: { userId: 'u1' }, requestId: 'r1', transport: 'http' },
          app,
        }
      )
    ).rejects.toSatisfy((e: unknown) => {
      if (!isAppError(e)) return false;
      return e.code === 'not_found' && e.message === 'Profile not found.' && e.retryable === false;
    });
  });

  it('successful query tools do not attach an error field', async () => {
    const sb = createMcpMockSupabase();
    sb.respond('current_user_maxes.list', {
      data: [{ user_id: 'u1', exercise_name: 'Squat', weight_lbs: 315 }],
      error: null,
    });
    const app = buildApp(sb as any);
    const tool = app.tools.find((t) => t.name === 'get_maxes')!;
    const result = await tool.execute(
      {},
      {
        request: { identity: { userId: 'u1' }, requestId: 'r1', transport: 'http' },
        app,
      }
    );
    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
  });
});

describe('tool list: program start date is write-once', () => {
  const app = buildApp(createMcpMockSupabase() as any);

  it('does not register shift_program', () => {
    expect(app.tools.map((t) => t.name)).not.toContain('shift_program');
  });

  it('registers 45 tools with unique names', () => {
    const names = app.tools.map((t) => t.name);
    expect(names).toHaveLength(45);
    expect(new Set(names).size).toBe(names.length);
  });

  it('update_profile declares program_start_date as always-invalid (so the SDK cannot strip it); complete_onboarding accepts it', () => {
    const updateProfile = app.tools.find((t) => t.name === 'update_profile')!;
    const completeOnboarding = app.tools.find((t) => t.name === 'complete_onboarding')!;
    const updateSchema = z.object(updateProfile.schema);
    expect(Object.keys(updateProfile.schema)).toContain('program_start_date');
    expect(updateSchema.safeParse({ age: 36 }).success).toBe(true);
    for (const input of [
      { program_start_date: '2026-05-04' },
      { age: 36, program_start_date: '2026-05-04' },
    ]) {
      const parsed = updateSchema.safeParse(input);
      expect(parsed.success).toBe(false);
      expect(JSON.stringify(parsed.error?.issues)).toContain("program_start_date can't be changed after onboarding");
    }
    expect(z.object(completeOnboarding.schema).safeParse({ program_start_date: '2026-05-04' }).success).toBe(true);
  });
});

describe('list_gyms wire format', () => {
  it('starts with the directive and still JSON-stringifies data, with primary added', async () => {
    const sb = createMcpMockSupabase();
    sb.respond('gym_members.list', {
      data: [{ gym_id: 'g1', role: 'owner', gyms: { id: 'g1', name: 'Home' } }],
      error: null,
    });
    const app = buildApp(sb as any);
    const tool = app.tools.find((t) => t.name === 'list_gyms')!;
    const result = await tool.execute(
      {},
      { request: { identity: { userId: 'u1' }, requestId: 'r1', transport: 'http' }, app },
    );
    expect(result.ok).toBe(true);
    expect(result.message.startsWith(
      'Use gym "Home" (g1) for everything. Omit gym_id in tool calls and it is used automatically.',
    )).toBe(true);
    expect(result.message).toContain('You have exactly one gym.');
    const json = result.message.slice(result.message.lastIndexOf('\n') + 1);
    expect(JSON.parse(json)).toEqual({
      gyms: [{ id: 'g1', name: 'Home', role: 'owner', primary: true }],
    });
    expect(result.data).toEqual({
      gyms: [{ id: 'g1', name: 'Home', role: 'owner', primary: true }],
    });
  });
});

describe('SERVER_INSTRUCTIONS', () => {
  const names = buildApp({} as any).tools.map((t) => t.name);

  it('is short enough to pay for in every conversation', () => {
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(2000);
  });

  it('carries the first-contact rule', () => {
    expect(SERVER_INSTRUCTIONS).toContain('get_onboarding_status');
    for (const v of ['finish_profile', 'build_first_program', 'follow_leader', 'none']) expect(SERVER_INSTRUCTIONS).toContain(v);
    expect(SERVER_INSTRUCTIONS).toMatch(/WHOLE named multi-week program/);
    expect(SERVER_INSTRUCTIONS).toContain('set_program_cycle');
    expect(SERVER_INSTRUCTIONS).toMatch(/pounds/);
    expect(SERVER_INSTRUCTIONS).toMatch(/never invent profile facts/i);
  });

  it('tells a group member to leave the program to the leader', () => {
    const line = SERVER_INSTRUCTIONS.split('\n').find((l) => l.startsWith('- follow_leader')) ?? '';
    expect(line).toMatch(/only the leader can write/i);
    expect(line).toMatch(/ask the leader/i);
    for (const t of ['save_workout_program', 'generate_workout_program', 'set_program_cycle']) expect(line).toContain(t);
  });

  it('lists follow_leader in both onboarding tool descriptions', () => {
    const app = buildApp({} as any);
    for (const n of ['get_onboarding_status', 'complete_onboarding']) {
      const d = app.tools.find((t) => t.name === n)!.description;
      expect(d, n).toContain('follow_leader');
    }
    expect(app.tools.find((t) => t.name === 'get_onboarding_status')!.description).toContain('follows_leader');
  });

  it('only names tools that exist', () => {
    const allowedValues = new Set(['finish_profile', 'build_first_program', 'follow_leader', 'next_step', 'invalid_args', 'rate_limited']);
    const words = SERVER_INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
    expect(words.length).toBeGreaterThan(5);
    for (const w of new Set(words)) expect(names.includes(w) || allowedValues.has(w), w).toBe(true);
  });
});

describe('profile enums match the database CHECK constraints', () => {
  const app = buildApp({} as any);
  const schemaOf = (name: string) => z.object(app.tools.find((t) => t.name === name)!.schema);

  for (const tool of ['update_profile', 'complete_onboarding']) {
    describe(tool, () => {
      it('accepts exactly male, female, other for gender', () => {
        for (const g of ['male', 'female', 'other']) expect(schemaOf(tool).safeParse({ gender: g }).success).toBe(true);
        for (const g of ['non-binary', 'Male', 'nonbinary', 'unspecified', '']) {
          expect(schemaOf(tool).safeParse({ gender: g }).success, g).toBe(false);
        }
      });

      it('accepts exactly home and gym for workout_location', () => {
        for (const l of ['home', 'gym']) expect(schemaOf(tool).safeParse({ workout_location: l }).success).toBe(true);
        for (const l of ['outdoor', 'outdoors', 'Gym', 'park', '']) {
          expect(schemaOf(tool).safeParse({ workout_location: l }).success, l).toBe(false);
        }
      });

      it('names the allowed values in the field descriptions and no longer suggests non-binary or outdoor', () => {
        const t = app.tools.find((x) => x.name === tool)!;
        const shape = t.schema as Record<string, { description?: string }>;
        expect(shape.gender.description).toContain('male, female, other');
        expect(shape.workout_location.description).toContain('home, gym');
        const everything = JSON.stringify([t.description, ...Object.values(shape).map((f) => f.description)]);
        expect(everything).not.toMatch(/non-binary|outdoor/);
      });
    });
  }
});
