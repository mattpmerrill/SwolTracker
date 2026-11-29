import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProgramCyclesRepo } from './programCycles'
import { RepositoryWriteError } from '../writeErrors'
import { createMockSupabase } from '../../test/mockSupabase'

const callsFor = (sb, name) => sb.calls.filter(([table, method]) => table === 'program_cycles' && method === name)

const row = (overrides = {}) => ({
  id: 'c1',
  gym_id: 'g1',
  name: 'Strength Block',
  goal: 'Add 10 lb to the squat',
  start_week: 41,
  week_count: 4,
  source: 'app',
  created_by: 'u1',
  created_at: '2026-11-02T10:00:00Z',
  reviewed_at: null,
  ...overrides,
})

const mapped = {
  id: 'c1',
  gymId: 'g1',
  name: 'Strength Block',
  goal: 'Add 10 lb to the squat',
  startWeek: 41,
  weekCount: 4,
  source: 'app',
  createdBy: 'u1',
  createdAt: '2026-11-02T10:00:00Z',
  reviewedAt: null,
}

const input = {
  gymId: 'g1',
  name: 'Strength Block',
  goal: 'Add 10 lb to the squat',
  startWeek: 41,
  weeks: [{ Monday: { exercises: [] } }, { Monday: { exercises: [] } }],
}

afterEach(() => vi.restoreAllMocks())

describe('programCyclesRepo.getProgramCycles', () => {
  it('selects the explicit columns for one gym ordered by start week', async () => {
    const sb = createMockSupabase()
    sb.respond('program_cycles', 'list', { data: [row()], error: null })
    const repo = createProgramCyclesRepo(sb)

    expect(await repo.getProgramCycles('g1')).toEqual([mapped])
    expect(callsFor(sb, 'select')[0][2]).toEqual([
      'id, gym_id, name, goal, start_week, week_count, source, created_by, created_at, reviewed_at',
    ])
    expect(callsFor(sb, 'eq').map(([, , args]) => args)).toEqual([['gym_id', 'g1']])
    expect(callsFor(sb, 'order')[0][2]).toEqual(['start_week', { ascending: true }])
  })

  it('returns [] for no rows and null (logged) for a failed load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sb = createMockSupabase()
    const repo = createProgramCyclesRepo(sb)

    sb.respond('program_cycles', 'list', { data: [], error: null })
    expect(await repo.getProgramCycles('g1')).toEqual([])
    sb.respond('program_cycles', 'list', { data: null, error: null })
    expect(await repo.getProgramCycles('g1')).toEqual([])
    expect(error).not.toHaveBeenCalled()

    sb.respond('program_cycles', 'list', { data: null, error: { message: 'boom' } })
    expect(await repo.getProgramCycles('g1')).toBeNull()
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('drops rows that cannot be mapped instead of failing the whole read', async () => {
    const sb = createMockSupabase()
    sb.respond('program_cycles', 'list', {
      data: [row({ id: 'c1' }), row({ id: 'bad', source: 'mystery' }), row({ id: 'c2', start_week: 45, week_count: 2 })],
      error: null,
    })
    const cycles = await createProgramCyclesRepo(sb).getProgramCycles('g1')
    expect(cycles.map((c) => c.id)).toEqual(['c1', 'c2'])
  })

  it('does not query without a gym or a client', async () => {
    const sb = createMockSupabase()
    expect(await createProgramCyclesRepo(sb).getProgramCycles(null)).toBeNull()
    expect(await createProgramCyclesRepo(null).getProgramCycles('g1')).toBeNull()
    expect(sb.from).not.toHaveBeenCalled()
  })
})

describe('programCyclesRepo.createProgramCycle', () => {
  it('calls create_program_cycle with the exact arguments and maps the returned row', async () => {
    const sb = createMockSupabase()
    sb.respond('rpc.create_program_cycle', { data: row(), error: null })
    const repo = createProgramCyclesRepo(sb)

    expect(await repo.createProgramCycle(input)).toEqual(mapped)
    expect(sb.rpc).toHaveBeenCalledTimes(1)
    expect(sb.rpc).toHaveBeenCalledWith('create_program_cycle', {
      p_gym_id: 'g1',
      p_name: 'Strength Block',
      p_goal: 'Add 10 lb to the squat',
      p_start_week: 41,
      p_weeks: input.weeks,
      p_source: 'app',
      p_ai_notes: null,
    })
  })

  it('passes an explicit source and notes through, and sends a missing goal as null', async () => {
    const sb = createMockSupabase()
    sb.respond('rpc.create_program_cycle', { data: row({ source: 'chad', goal: null }), error: null })
    const repo = createProgramCyclesRepo(sb)

    const cycle = await repo.createProgramCycle({ ...input, goal: undefined, source: 'chad', aiNotes: 'Why this block' })
    expect(cycle.source).toBe('chad')
    expect(sb.rpc.mock.calls[0][1]).toMatchObject({ p_goal: null, p_source: 'chad', p_ai_notes: 'Why this block' })
  })

  it('rejects with kind db and the SQLSTATE when the caller is not the gym owner', async () => {
    const sb = createMockSupabase()
    sb.respond('rpc.create_program_cycle', { data: null, error: { code: '42501', message: 'not the gym owner' } })
    const failure = await createProgramCyclesRepo(sb).createProgramCycle(input).catch((e) => e)

    expect(failure).toBeInstanceOf(RepositoryWriteError)
    expect(failure).toMatchObject({ operation: 'createProgramCycle', kind: 'db', code: '42501' })
  })

  it('keeps 22023 and 23P01 distinguishable for the caller', async () => {
    const sb = createMockSupabase()
    const repo = createProgramCyclesRepo(sb)
    for (const code of ['22023', '23P01']) {
      sb.respond('rpc.create_program_cycle', { data: null, error: { code, message: 'rejected' } })
      await expect(repo.createProgramCycle(input)).rejects.toMatchObject({ kind: 'db', code })
    }
  })

  it('rejects with kind network when the request never reached the server', async () => {
    const sb = createMockSupabase()
    sb.respond('rpc.create_program_cycle', { data: null, error: { message: 'Load failed' } })
    await expect(createProgramCyclesRepo(sb).createProgramCycle(input)).rejects.toMatchObject({
      kind: 'network',
      operation: 'createProgramCycle',
    })
  })

  it('classifies an expired session as auth and does not replay the write', async () => {
    const sb = createMockSupabase()
    sb.respond('rpc.create_program_cycle', { data: null, error: { code: 'PGRST301', message: 'JWT expired' } })
    await expect(createProgramCyclesRepo(sb).createProgramCycle(input)).rejects.toMatchObject({ kind: 'auth' })
    expect(sb.rpc).toHaveBeenCalledTimes(1)
  })

  it('wraps a thrown transport failure instead of leaking it', async () => {
    const sb = createMockSupabase()
    sb.rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(createProgramCyclesRepo(sb).createProgramCycle(input)).rejects.toMatchObject({ kind: 'network' })
  })

  it('treats a success with no usable cycle as a failure, not as null', async () => {
    const sb = createMockSupabase()
    const repo = createProgramCyclesRepo(sb)
    sb.respond('rpc.create_program_cycle', { data: null, error: null })
    await expect(repo.createProgramCycle(input)).rejects.toBeInstanceOf(RepositoryWriteError)
    sb.respond('rpc.create_program_cycle', { data: row({ source: 'mystery' }), error: null })
    await expect(repo.createProgramCycle(input)).rejects.toBeInstanceOf(RepositoryWriteError)
  })

  it('rejects without a client', async () => {
    await expect(createProgramCyclesRepo(null).createProgramCycle(input)).rejects.toBeInstanceOf(RepositoryWriteError)
  })
})

describe('programCyclesRepo.markProgramCycleReviewed', () => {
  it('updates reviewed_at for that id only and returns the mapped cycle', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
    try {
      const sb = createMockSupabase()
      sb.respond('program_cycles', 'maybeSingle', { data: row({ reviewed_at: '2026-11-28T12:00:00.000Z' }), error: null })
      const cycle = await createProgramCyclesRepo(sb).markProgramCycleReviewed('c1')

      expect(cycle).toMatchObject({ id: 'c1', reviewedAt: '2026-11-28T12:00:00.000Z' })
      expect(callsFor(sb, 'update')[0][2]).toEqual([{ reviewed_at: '2026-11-28T12:00:00.000Z' }])
      expect(callsFor(sb, 'eq').map(([, , args]) => args)).toEqual([['id', 'c1']])
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects when no row comes back, because RLS filtered the update', async () => {
    const sb = createMockSupabase()
    sb.respond('program_cycles', 'maybeSingle', { data: null, error: null })
    await expect(createProgramCyclesRepo(sb).markProgramCycleReviewed('c1')).rejects.toMatchObject({
      name: 'RepositoryWriteError',
      operation: 'markProgramCycleReviewed',
      kind: 'db',
    })
  })

  it('rejects with the classified error on a failed update', async () => {
    const sb = createMockSupabase()
    sb.respond('program_cycles', 'maybeSingle', { data: null, error: { message: 'Load failed' } })
    await expect(createProgramCyclesRepo(sb).markProgramCycleReviewed('c1')).rejects.toMatchObject({ kind: 'network' })
    sb.respond('program_cycles', 'maybeSingle', { data: null, error: { code: '42501', message: 'denied' } })
    await expect(createProgramCyclesRepo(sb).markProgramCycleReviewed('c1')).rejects.toMatchObject({ kind: 'db', code: '42501' })
  })
})
