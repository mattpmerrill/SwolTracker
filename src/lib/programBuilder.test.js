import { describe, expect, it, vi } from 'vitest'
import {
  assessProgram,
  classifyLlmFailure,
  generateProgram,
  regenerateWeek,
  requestCapFor,
  saveGeneratedProgram,
  SPARE_REQUESTS,
  WEEK_CONCURRENCY,
} from './programBuilder'
import { weekProgramSchema } from './programSchema'
import { RepositoryWriteError } from './writeErrors'
import { llmError, makeBrief, makeContext, makeOutline, makeWeek, scriptedLlm } from '../test/programFixtures'

const run = (overrides = {}, llmOptions) => {
  const llm = overrides.llm ?? scriptedLlm(overrides.script, llmOptions)
  const onProgress = vi.fn()
  const promise = generateProgram({ brief: makeBrief(), context: makeContext(), onProgress, ...overrides, llm })
  return promise.then((result) => ({ result, llm, onProgress }))
}

const types = (llm) => llm.calls.map((c) => c.requestType)
const weekNumbers = (llm) => llm.calls.filter((c) => c.requestType === 'program_week').map((c) => c.weekNumber)
const reply = (week) => JSON.stringify(week)
// A week the server would refuse: a warm-up scheme in reps.
const longReps = () => ({ ...makeWeek(0), Monday: { focus: 'x', exercises: [{ name: 'Bench Press', sets: 3, reps: 'r'.repeat(20) }] } })

describe('generateProgram: a 4-week program', () => {
  it('asks for the outline, then week 1 alone, then the other weeks two at a time', async () => {
    const { result, llm } = await run()

    expect(result.ok).toBe(true)
    expect(types(llm)).toEqual(['program_outline', 'program_week', 'program_week', 'program_week', 'program_week'])
    expect(weekNumbers(llm)[0]).toBe(1)
    expect(weekNumbers(llm).slice(1).sort()).toEqual([2, 3, 4])
    // week 1 and the outline run alone; the rest overlap, but never more than the limit
    expect(llm.calls[0].inFlight).toBe(0)
    expect(llm.calls[1].inFlight).toBe(0)
    expect(llm.maxInFlight).toBe(WEEK_CONCURRENCY)
  })

  it('writes the later weeks from week 1 as a template and returns the program in week order', async () => {
    const { result, llm } = await run()

    expect(llm.calls[1].userPrompt).toContain('This is the first week of the program')
    for (const call of llm.calls.slice(2)) {
      expect(call.requestType).toBe('program_week')
      expect(call.userPrompt).toContain('WEEK 1, AS WRITTEN')
    }
    expect(result.program.name).toBe('Winter Strength Block')
    expect(result.program.goal).toBe('Add 10 lb to the bench and squat')
    expect(result.program.weeks).toHaveLength(4)
    result.program.weeks.forEach((week, i) => {
      expect(week.Monday.exercises[0].percentages).toEqual([70 + i, 72 + i, 74 + i])
    })
    expect(result.copiedWeeks).toEqual([])
    expect(result.regeneratedWeeks).toEqual([])
    expect(result.filledRestDays).toEqual([[], [], [], []])
  })

  // The real first run: the model named the program after the running weeks it was handed.
  it('saves and announces the program without the running week the model put in its name', async () => {
    const named = makeOutline(4, { name: 'Phase 2 Rebuild & Overload: Weeks 13-16', goal: 'Weeks 13-16' })
    const { result, onProgress } = await run({ script: (call) => (call.requestType === 'program_outline' ? JSON.stringify(named) : undefined) })

    expect(result.ok).toBe(true)
    expect(result.program.name).toBe('Phase 2 Rebuild & Overload')
    expect(result.program.goal).toBe('build a base')
    expect(onProgress.mock.calls[0][0].label).toBe('Planned: Phase 2 Rebuild & Overload')
  })

  it('counts requests and tokens, and reports progress after every step', async () => {
    const { result, onProgress } = await run()

    expect(result.usage).toEqual({ requests: 5, promptTokens: 5000, completionTokens: 10000 })
    const events = onProgress.mock.calls.map(([event]) => event)
    expect(events.map((e) => [e.stage, e.weeksDone])).toEqual([
      ['outline', 0],
      ['week', 1],
      ['week', 2],
      ['week', 3],
      ['week', 4],
      ['checking', 4],
    ])
    expect(events.every((e) => e.weekCount === 4 && typeof e.label === 'string' && e.label)).toBe(true)
  })

  it('reports weeks left out by the model as rest days it filled in', async () => {
    const { Sunday: _s, Saturday: _a, ...partial } = makeWeek(1)
    const { result } = await run({ script: (call) => (call.weekNumber === 2 ? reply(partial) : undefined) })
    expect(result.ok).toBe(true)
    expect(result.filledRestDays[1]).toEqual(['Saturday', 'Sunday'])
    expect(result.program.weeks[1].Sunday).toEqual({ focus: 'Rest Day', exercises: [] })
  })

  it('rejects a request that is not valid before spending anything', async () => {
    const llm = scriptedLlm()
    const bad = await generateProgram({ brief: { weekCount: 13 }, context: makeContext(), llm })
    expect(bad).toMatchObject({ ok: false, stage: 'input', reason: 'invalid', weeksDone: [] })
    const noGoal = await generateProgram({ brief: { weekCount: 4, direction: 'change_focus' }, context: makeContext(), llm })
    expect(noGoal.message).toMatch(/new program is for/)
    expect(llm.calls).toHaveLength(0)
  })
})

describe('generateProgram: retries', () => {
  it('asks a week again with the exact problems when it fails validation', async () => {
    const { result, llm } = await run({ script: (call) => (call.weekNumber === 3 && call.attempt === 1 ? reply(longReps()) : undefined) })

    expect(result.ok).toBe(true)
    const week3 = llm.calls.filter((c) => c.weekNumber === 3)
    expect(week3).toHaveLength(2)
    expect(week3[0].userPrompt).not.toContain('REJECTED')
    expect(week3[1].userPrompt).toContain('YOUR PREVIOUS REPLY WAS REJECTED')
    expect(week3[1].userPrompt).toContain('- Monday.exercises.0.reps: must be at most 16 characters')
    expect(result.usage.requests).toBe(6)
  })

  it('asks the outline again with the exact problems', async () => {
    const { result, llm } = await run({ script: (call) => (call.requestType === 'program_outline' && call.attempt === 1 ? JSON.stringify(makeOutline(3)) : undefined) })

    expect(result.ok).toBe(true)
    expect(types(llm).slice(0, 2)).toEqual(['program_outline', 'program_outline'])
    expect(llm.calls[1].userPrompt).toContain('- weeks: has 3 entries but the program has exactly 4 weeks')
  })

  it('stops with the outline stage when the outline is wrong twice', async () => {
    const { result, llm } = await run({ script: (call) => (call.requestType === 'program_outline' ? 'Sure! Here is a plan.' : undefined) })

    expect(result).toMatchObject({ ok: false, stage: 'outline', reason: 'invalid', weeksDone: [null, null, null, null] })
    expect(result.outline).toBeUndefined()
    expect(llm.calls).toHaveLength(2)
  })

  it('never asks for one week more than twice, and keeps the weeks that worked', async () => {
    const { result, llm } = await run({ script: (call) => (call.weekNumber === 3 ? reply(longReps()) : undefined) })

    expect(result).toMatchObject({ ok: false, stage: 'week', weekIndex: 2, reason: 'invalid' })
    expect(result.message).toMatch(/^Week 3 did not come out right/)
    expect(result.message).toMatch(/weeks that worked are kept/)
    expect(result.issues[0]).toMatch(/reps/)
    expect(llm.calls.filter((c) => c.weekNumber === 3)).toHaveLength(2)
    expect(result.weeksDone[0]).not.toBeNull()
    expect(result.weeksDone[1]).not.toBeNull()
    expect(result.weeksDone[2]).toBeNull()
    expect(result.outline.name).toBe('Winter Strength Block')
  })

  it('resumes by generating only what is missing', async () => {
    const first = await run({ script: (call) => (call.weekNumber === 3 ? reply(longReps()) : undefined) })
    const missing = first.result.weeksDone.map((week, i) => (week ? -1 : i + 1)).filter((n) => n > 0)

    const { result, llm } = await run({
      resume: { outline: first.result.outline, weeks: first.result.weeksDone, filledRestDays: first.result.filledRestDays },
    })

    expect(result.ok).toBe(true)
    expect(types(llm).every((type) => type === 'program_week')).toBe(true)
    expect(weekNumbers(llm).sort()).toEqual(missing)
    expect(missing).toContain(3)
    expect(result.program.weeks).toHaveLength(4)
    expect(result.program.weeks.every(Boolean)).toBe(true)
    // the weeks that were kept are the very ones from the first run
    first.result.weeksDone.forEach((week, i) => {
      if (week) expect(result.program.weeks[i]).toEqual(week)
    })
  })

  it('resumes from week 1 with the same outline and writes the other weeks from week 1 as the template', async () => {
    const outline = makeOutline(4)
    const week1 = weekProgramSchema.parse(makeWeek(0))
    const { result, llm, onProgress } = await run({ resume: { outline, weeks: [week1] } })

    expect(result.ok).toBe(true)
    expect(weekNumbers(llm).sort()).toEqual([2, 3, 4])
    expect(llm.calls[0].userPrompt).toContain('WEEK 1, AS WRITTEN')
    // no outline step happened, so no outline event
    expect(onProgress.mock.calls.map(([e]) => e.stage)).not.toContain('outline')
  })

  it('ignores a saved outline that does not fit this request, and the weeks written from it', async () => {
    const { result, llm } = await run({ resume: { outline: makeOutline(3), weeks: [makeWeek(0)] } })
    expect(result.ok).toBe(true)
    expect(types(llm)[0]).toBe('program_outline')
    expect(weekNumbers(llm).sort()).toEqual([1, 2, 3, 4])
  })

  it('makes no request at all when a resume already has everything', async () => {
    const weeks = [0, 1, 2, 3].map((i) => weekProgramSchema.parse(makeWeek(i)))
    const { result, llm } = await run({ resume: { outline: makeOutline(4), weeks } })
    expect(result.ok).toBe(true)
    expect(llm.calls).toHaveLength(0)
    expect(result.usage.requests).toBe(0)
  })
})

describe('generateProgram: failures of the request itself', () => {
  it.each([
    ['truncated', { code: 'llm_truncated', errorType: 'output_truncated', status: 502 }, /ran out of room/, 'cut off'],
    ['empty', { code: 'llm_empty', errorType: 'output_empty', status: 502 }, /sent back nothing/, 'was empty'],
  ])('a %s reply is tried once more, with a hint to write less', async (reason, fields, message, hint) => {
    const { result, llm } = await run({ script: (call) => { if (call.weekNumber === 2) throw llmError(fields) } })

    expect(result).toMatchObject({ ok: false, stage: 'week', weekIndex: 1, reason })
    expect(result.message).toMatch(message)
    const week2 = llm.calls.filter((c) => c.weekNumber === 2)
    expect(week2).toHaveLength(2)
    expect(week2[1].userPrompt).toContain(hint)
  })

  it('recovers when the retry after a cut-off reply works', async () => {
    const { result } = await run({
      script: (call) => { if (call.weekNumber === 2 && call.attempt === 1) throw llmError({ code: 'llm_truncated', errorType: 'output_truncated' }) },
    })
    expect(result.ok).toBe(true)
    expect(result.usage.requests).toBe(6)
  })

  it('does not retry the daily limit, shows the server sentence and starts no more weeks', async () => {
    const sentence = 'Daily AI program-week limit reached (80/day). Try again tomorrow.'
    const { result, llm } = await run({
      script: (call) => { if (call.weekNumber === 2) throw llmError({ errorType: 'daily_limit', status: 429, message: sentence }) },
    })

    expect(result).toMatchObject({ ok: false, stage: 'week', weekIndex: 1, reason: 'daily_limit' })
    expect(result.message).toContain(sentence)
    expect(llm.calls.filter((c) => c.weekNumber === 2)).toHaveLength(1)
    expect(weekNumbers(llm)).not.toContain(4)
    expect(result.weeksDone[0]).not.toBeNull()
  })

  it('does not retry the daily limit on the outline either', async () => {
    const { result, llm } = await run({
      script: () => { throw llmError({ errorType: 'daily_limit', status: 429, message: 'Daily AI generation limit reached (20/day). Try again tomorrow.' }) },
    })
    expect(result).toMatchObject({ ok: false, stage: 'outline', reason: 'daily_limit' })
    expect(result.message).toBe('Daily AI generation limit reached (20/day). Try again tomorrow.')
    expect(llm.calls).toHaveLength(1)
  })

  it('does not retry an expired session, and says to sign in', async () => {
    const { result, llm } = await run({ script: () => { throw llmError({ status: 401, errorType: 'default' }) } })
    expect(result).toMatchObject({ ok: false, stage: 'outline', reason: 'error' })
    expect(result.message).toMatch(/Sign in again/)
    expect(llm.calls).toHaveLength(1)
  })

  it('tells a lost connection and a timeout apart, and retries each once', async () => {
    const offline = await run({
      script: (call) => { if (call.weekNumber === 1) throw llmError({ errorType: 'default', originalError: new TypeError('Failed to fetch') }) },
    })
    expect(offline.result).toMatchObject({ ok: false, stage: 'week', weekIndex: 0, reason: 'network' })
    expect(offline.result.message).toMatch(/Could not reach the server/)
    expect(offline.llm.calls.filter((c) => c.weekNumber === 1)).toHaveLength(2)

    const slow = await run({ script: (call) => { if (call.weekNumber === 1) throw llmError({ errorType: 'timeout' }) } })
    expect(slow.result).toMatchObject({ ok: false, reason: 'timeout' })
    expect(slow.llm.calls.filter((c) => c.weekNumber === 1)).toHaveLength(2)
  })

  it('retries an error it cannot name once, then reports it', async () => {
    const { result, llm } = await run({ script: (call) => { if (call.weekNumber === 1) throw llmError({ errorType: 'server_error', status: 500 }) } })
    expect(result).toMatchObject({ ok: false, stage: 'week', weekIndex: 0, reason: 'error' })
    expect(llm.calls.filter((c) => c.weekNumber === 1)).toHaveLength(2)
    // week 1 failed, so nothing was written from it
    expect(weekNumbers(llm)).toEqual([1, 1])
  })

  it('treats a model that answers with something that is not text as empty', async () => {
    const { result } = await run({ script: () => ({ content: null }) })
    expect(result).toMatchObject({ ok: false, stage: 'outline', reason: 'empty' })
  })
})

describe('classifyLlmFailure', () => {
  const classify = (fields, signal) => classifyLlmFailure(llmError(fields), signal)

  it.each([
    [{ errorType: 'daily_limit', status: 429 }, 'daily_limit', false],
    [{ errorType: 'rate_limit', status: 429 }, 'error', true],
    [{ status: 401 }, 'error', false],
    [{ errorType: 'invalid_key' }, 'error', false],
    [{ code: 'llm_truncated' }, 'truncated', true],
    [{ errorType: 'output_empty' }, 'empty', true],
    [{ errorType: 'timeout' }, 'timeout', true],
    [{ errorType: 'default', originalError: new TypeError('Load failed') }, 'network', true],
    [{ errorType: 'server_error', status: 500 }, 'error', true],
    [{ name: 'AbortError' }, 'cancelled', false],
  ])('%j is %s (retry: %s)', (fields, reason, retryable) => {
    expect(classify(fields)).toMatchObject({ reason, retryable })
  })

  it('treats anything as a cancel once the signal has fired', () => {
    const controller = new AbortController()
    controller.abort()
    expect(classify({ errorType: 'timeout' }, controller.signal).reason).toBe('cancelled')
  })

  it('does not take a thrown string or nothing at all for a crash', () => {
    expect(classifyLlmFailure(undefined)).toMatchObject({ reason: 'error', retryable: true })
    expect(classifyLlmFailure('boom')).toMatchObject({ reason: 'error', retryable: true })
  })
})

describe('generateProgram: copied weeks, variety and the request cap', () => {
  it('writes a copied week again with an instruction not to repeat the week before', async () => {
    const copy = reply(makeWeek(1))
    const { result, llm } = await run({
      script: (call) => {
        if (call.weekNumber === 3 && call.attempt === 1) return copy
        if (call.weekNumber === 3 && call.attempt === 2) return reply(makeWeek(5))
        return undefined
      },
    })

    expect(result.ok).toBe(true)
    expect(result.regeneratedWeeks).toEqual([2])
    expect(result.copiedWeeks).toEqual([])
    const fix = llm.calls.filter((c) => c.weekNumber === 3)[1]
    expect(fix.index).toBe(llm.calls.length - 1)
    expect(fix.userPrompt).toContain('DO NOT REPEAT A WEEK')
    expect(result.program.weeks[2].Monday.exercises[0].percentages).toEqual([75, 77, 79])
    expect(result.usage.requests).toBe(6)
  })

  it('tries a copied week once, and says so when it is still a copy', async () => {
    const { result, llm } = await run({ script: (call) => (call.weekNumber >= 2 ? reply(makeWeek(1)) : undefined) })

    // weeks 2, 3 and 4 are one and the same: 3 repeats 2, 4 repeats 3
    expect(result.ok).toBe(true)
    expect(llm.calls.filter((c) => c.weekNumber === 3)).toHaveLength(2)
    expect(llm.calls.filter((c) => c.weekNumber === 4)).toHaveLength(2)
    expect(llm.calls.filter((c) => c.weekNumber === 2)).toHaveLength(1)
    expect(result.copiedWeeks).toEqual([2, 3])
    expect(result.regeneratedWeeks).toEqual([])
  })

  it('keeps a copied week when the fix request itself fails', async () => {
    const { result } = await run({
      script: (call) => {
        if (call.weekNumber === 3 && call.attempt === 1) return reply(makeWeek(1))
        if (call.weekNumber === 3) throw llmError({ errorType: 'timeout' })
        return undefined
      },
    })
    expect(result.ok).toBe(true)
    expect(result.copiedWeeks).toEqual([2])
  })

  it('stops at the cap and says which weeks still repeat', async () => {
    // 5 requests are planned (outline + 4 weeks), so the cap is 5 + SPARE_REQUESTS.
    // The outline and each of weeks 2 to 4 spend one spare request on a retry, and week 3 comes back
    // as a copy of week 2, so there is nothing left to fix it with.
    const bad = reply(longReps())
    const { result, llm } = await run({
      script: (call) => {
        if (call.requestType === 'program_outline' && call.attempt === 1) return 'not json'
        if (call.weekNumber >= 2 && call.attempt === 1) return bad
        if (call.weekNumber === 3 && call.attempt === 2) return reply(makeWeek(1))
        if (call.weekNumber === 2 && call.attempt === 2) return reply(makeWeek(1))
        return undefined
      },
    })

    expect(SPARE_REQUESTS).toBe(4)
    expect(llm.calls).toHaveLength(requestCapFor(5))
    expect(result.ok).toBe(true)
    expect(result.usage.requests).toBe(9)
    expect(result.copiedWeeks).toEqual([2])
    expect(result.regeneratedWeeks).toEqual([])
  })

  it('stops a 12-week run at the cap when every week needs its retry', async () => {
    // Without a cap this would be up to 25 requests. With it the run ends at 13 + SPARE_REQUESTS and
    // the lifter can resume, which starts a new run with a new cap.
    const { result, llm } = await run(
      { brief: makeBrief({ weekCount: 12 }), script: (call) => (call.weekNumber >= 2 && call.attempt === 1 ? 'not json' : undefined) },
      { weekCount: 12 },
    )
    expect(result.ok).toBe(false)
    expect(result.stage).toBe('week')
    expect(llm.calls).toHaveLength(requestCapFor(13))
    expect(result.usage.requests).toBe(requestCapFor(13))
    expect(result.weeksDone.filter(Boolean).length).toBeGreaterThan(1)
  })

  it('surfaces a low-variety program: the same accessories as the last one', async () => {
    const context = makeContext({
      previousProgram: { name: 'Same Again', goal: '', weeks: [makeWeek(0), makeWeek(2)] },
    })
    const { result } = await run({ context })

    expect(result.ok).toBe(true)
    expect(result.varietyText.level).toBe('low')
    expect(result.variety.accessoryNewShare).toBe(0)
    expect(result.varietyText.detail).toMatch(/repeat from your last program/)
  })

  it('reports good variety for new accessories, and no comparison without a previous program', async () => {
    const good = await run()
    expect(good.result.varietyText.level).toBe('good')
    expect(good.result.variety.keptMainLifts).toEqual(['Back Squat', 'Bench Press', 'Deadlift'])

    const first = await run({ context: makeContext({ previousProgram: null }) })
    expect(first.result.varietyText.level).toBe('first')
  })

  it('"more variety" reaches the outline request', async () => {
    const { llm } = await run({ brief: makeBrief({ forceVariety: true }) })
    expect(llm.calls[0].userPrompt).toContain('at least two thirds of the accessory exercises must be new')
    const plain = await run()
    expect(plain.llm.calls[0].userPrompt).not.toContain('at least two thirds')
  })

  it('assessProgram scores weeks against the previous program for the UI after a week was redone', () => {
    const context = makeContext()
    const weeks = [makeWeek(0), makeWeek(0)]
    const assessment = assessProgram({ context, weeks })
    expect(assessment.copiedWeeks).toEqual([1])
    expect(assessment.varietyText.level).toBe('good')
  })
})

describe('generateProgram: cancelling', () => {
  it('sends nothing when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const { result, llm } = await run({ signal: controller.signal })
    expect(result).toMatchObject({ ok: false, stage: 'outline', reason: 'cancelled', message: 'Stopped. Nothing was saved.' })
    expect(llm.calls).toHaveLength(0)
  })

  it('stops starting weeks after the signal fires and resolves as cancelled with the weeks that finished', async () => {
    const controller = new AbortController()
    const { result, llm } = await run({
      signal: controller.signal,
      script: (call) => { if (call.weekNumber === 1) controller.abort() },
    })

    expect(result).toMatchObject({ ok: false, reason: 'cancelled' })
    expect(types(llm)).toEqual(['program_outline', 'program_week'])
    expect(result.outline.name).toBe('Winter Strength Block')
    expect(result.message).not.toMatch(/kept/)
  })

  it('does not wait for a request that never comes back', async () => {
    const controller = new AbortController()
    const llm = () => new Promise(() => {})
    const pending = generateProgram({ brief: makeBrief(), context: makeContext(), llm, signal: controller.signal })
    queueMicrotask(() => controller.abort())
    await expect(pending).resolves.toMatchObject({ ok: false, stage: 'outline', reason: 'cancelled' })
  })

  it('keeps what two weeks in flight produced when it is cancelled between them', async () => {
    const controller = new AbortController()
    const { result, llm } = await run({
      signal: controller.signal,
      script: (call) => { if (call.weekNumber === 2) controller.abort() },
    })
    expect(result.reason).toBe('cancelled')
    expect(result.weeksDone[0]).not.toBeNull()
    expect(weekNumbers(llm)).not.toContain(4)
  })
})

describe('generateProgram: a 1- or 2-week request', () => {
  it('plans one week with a single request and no outline', async () => {
    const { result, llm } = await run({ brief: makeBrief({ weekCount: 1, startWeek: 30 }) }, { weekCount: 1 })

    expect(result.ok).toBe(true)
    expect(types(llm)).toEqual(['program_week'])
    expect(result.program.name).toBe('One-week plan')
    expect(result.program.weeks).toHaveLength(1)
    expect(result.usage.requests).toBe(1)
    expect(llm.calls[0].userPrompt).toContain('Weekly split: not fixed')
  })

  it('plans two weeks with two requests, the second written from the first', async () => {
    const { result, llm, onProgress } = await run({ brief: makeBrief({ weekCount: 2 }) }, { weekCount: 2 })

    expect(result.ok).toBe(true)
    expect(weekNumbers(llm)).toEqual([1, 2])
    expect(llm.calls[1].userPrompt).toContain('WEEK 1, AS WRITTEN')
    expect(onProgress.mock.calls.map(([e]) => e.stage)).toEqual(['outline', 'week', 'week', 'checking'])
  })

  it('makes the first week a deload for deload_first', async () => {
    const { llm } = await run({ brief: makeBrief({ weekCount: 2, direction: 'deload_first' }) })
    expect(llm.calls[0].userPrompt).toContain('This is the deload week')
    expect(llm.calls[1].userPrompt).not.toContain('This is the deload week')
  })
})

describe('regenerateWeek', () => {
  const outline = makeOutline(4)
  const weeks = [0, 1, 2, 3].map((i) => makeWeek(i))
  const redo = (overrides = {}, script) => {
    const llm = scriptedLlm(script)
    return regenerateWeek({ brief: makeBrief(), context: makeContext(), outline, weeks, weekIndex: 2, llm, ...overrides }).then((result) => ({ result, llm }))
  }

  it('writes one week from the template and shows the old week as the one not to repeat', async () => {
    const { result, llm } = await redo()

    expect(result.ok).toBe(true)
    expect(result.week.Monday.exercises[0].percentages).toEqual([72, 74, 76])
    expect(result.filledRestDays).toEqual([])
    expect(result.usage.requests).toBe(1)
    expect(llm.calls).toHaveLength(1)
    expect(llm.calls[0]).toMatchObject({ requestType: 'program_week', weekNumber: 3 })
    expect(llm.calls[0].userPrompt).toContain('WEEK 1, AS WRITTEN')
    expect(llm.calls[0].userPrompt).toContain('DO NOT REPEAT A WEEK')
  })

  it('redoes week 1 without a template', async () => {
    const { llm } = await redo({ weekIndex: 0 })
    expect(llm.calls[0].userPrompt).toContain('This is the first week of the program')
  })

  it('has the same retry rule: a second request with the problems, and no third', async () => {
    const { result, llm } = await redo({}, () => reply(longReps()))
    expect(result).toMatchObject({ ok: false, stage: 'week', weekIndex: 2, reason: 'invalid' })
    expect(llm.calls).toHaveLength(2)
    expect(llm.calls[1].userPrompt).toContain('- Monday.exercises.0.reps: must be at most 16 characters')

    const recovered = await redo({}, (call) => (call.attempt === 1 ? 'oops' : undefined))
    expect(recovered.result.ok).toBe(true)
    expect(recovered.llm.calls).toHaveLength(2)
  })

  it('does not retry the daily limit', async () => {
    const { result, llm } = await redo({}, () => { throw llmError({ errorType: 'daily_limit', status: 429, message: 'Daily AI program-week limit reached (80/day). Try again tomorrow.' }) })
    expect(result).toMatchObject({ ok: false, reason: 'daily_limit' })
    expect(llm.calls).toHaveLength(1)
  })

  it('refuses a week outside the program or a missing outline without a request', async () => {
    const outside = await redo({ weekIndex: 4 })
    expect(outside.result).toMatchObject({ ok: false, stage: 'input' })
    const noOutline = await redo({ outline: undefined })
    expect(noOutline.result).toMatchObject({ ok: false, stage: 'input' })
    expect(outside.llm.calls).toHaveLength(0)
    expect(noOutline.llm.calls).toHaveLength(0)
  })

  it('redoes a week of a short program without an outline', async () => {
    const { result } = await redo({ brief: makeBrief({ weekCount: 1 }), outline: undefined, weekIndex: 0, weeks: [makeWeek(0)] })
    expect(result.ok).toBe(true)
  })
})

describe('saveGeneratedProgram', () => {
  const program = (weekCount = 4) => ({
    name: 'Winter Strength Block',
    goal: 'Add 10 lb to the bench and squat',
    weeks: Array.from({ length: weekCount }, (_, i) => makeWeek(i)),
  })
  const fakeDb = (impl) => ({ createProgramCycle: vi.fn(impl ?? (async (input) => ({ id: 'c1', gymId: input.gymId, weekCount: input.weeks.length }))) })
  const save = (db, overrides = {}) => saveGeneratedProgram({ db, gymId: 'g1', brief: makeBrief(), program: program(), ...overrides })

  it('writes the cycle once, with the weeks in order, from the app', async () => {
    const db = fakeDb()
    const result = await save(db)

    expect(result).toEqual({ ok: true, cycle: { id: 'c1', gymId: 'g1', weekCount: 4 } })
    expect(db.createProgramCycle).toHaveBeenCalledTimes(1)
    const input = db.createProgramCycle.mock.calls[0][0]
    expect(input).toMatchObject({
      gymId: 'g1',
      name: 'Winter Strength Block',
      goal: 'Add 10 lb to the bench and squat',
      startWeek: 21,
      source: 'app',
      aiNotes: 'Left shoulder is cranky on dips; keep sessions under 60 minutes.',
    })
    expect(input.weeks).toHaveLength(4)
    input.weeks.forEach((week, i) => expect(week.Monday.exercises[0].percentages[0]).toBe(70 + i))
  })

  it('sends no notes when there are none', async () => {
    const db = fakeDb()
    await save(db, { brief: makeBrief({ notes: '' }) })
    expect(db.createProgramCycle.mock.calls[0][0].aiNotes).toBeNull()
  })

  it('cannot save a partial program: too few or too many weeks', async () => {
    for (const count of [3, 5]) {
      const db = fakeDb()
      const result = await save(db, { program: program(count) })
      expect(result).toMatchObject({ ok: false, reason: 'invalid_program' })
      expect(result.message).toBe(`The program has ${count} of 4 weeks, so nothing was saved.`)
      expect(db.createProgramCycle).not.toHaveBeenCalled()
    }
  })

  it('cannot save a week that breaks the schema, and names it', async () => {
    const db = fakeDb()
    const weeks = program().weeks
    weeks[2] = longReps()
    const result = await save(db, { program: { ...program(), weeks } })
    expect(result).toMatchObject({ ok: false, reason: 'invalid_program', message: 'Week 3 is not a complete week, so nothing was saved.' })
    const missingSlot = await save(db, { program: { ...program(), weeks: [...program().weeks.slice(0, 3), null] } })
    expect(missingSlot.reason).toBe('invalid_program')
    expect(db.createProgramCycle).not.toHaveBeenCalled()
  })

  it('refuses a program without a name or a gym, and a request that is not valid', async () => {
    const db = fakeDb()
    expect((await save(db, { program: { ...program(), name: '   ' } })).reason).toBe('invalid_program')
    expect((await save(db, { gymId: null })).reason).toBe('invalid_program')
    expect((await save(db, { brief: { weekCount: 4, direction: 'sideways' } })).reason).toBe('invalid_program')
    expect(db.createProgramCycle).not.toHaveBeenCalled()
  })

  it.each([
    ['not the gym owner', { kind: 'db', code: '42501', message: 'forbidden' }, 'not_owner', /Only the owner of this gym/],
    ['the server rejects the input', { kind: 'db', code: '22023', message: 'name must be 1 to 80 characters' }, 'rejected', /name must be 1 to 80 characters/],
    ['no connection', { kind: 'network', message: 'Failed to fetch' }, 'network', /Could not reach the server, so nothing was saved/],
    ['an expired session', { kind: 'auth', code: 'PGRST301', message: 'JWT expired' }, 'session_expired', /session expired/],
    ['an overlapping program', { kind: 'db', code: '23P01', message: 'conflicting key value' }, 'overlap', /overlap/],
    ['anything else', { kind: 'db', code: 'XX000', message: 'internal error at line 4 of some_function' }, 'error', /Nothing was saved/],
  ])('maps %s to a sentence for the lifter', async (_name, fields, reason, message) => {
    const { kind, ...rest } = fields
    const db = fakeDb(async () => { throw new RepositoryWriteError('createProgramCycle', { kind, ...rest }) })
    const result = await save(db)

    expect(result).toMatchObject({ ok: false, reason })
    expect(result.message).toMatch(message)
    expect(result.error).toBeInstanceOf(RepositoryWriteError)
  })

  it('never shows the database message of an unknown failure', async () => {
    const db = fakeDb(async () => { throw new RepositoryWriteError('createProgramCycle', { kind: 'db', code: 'XX000', message: 'internal error at line 4 of some_function' }) })
    expect((await save(db)).message).not.toContain('some_function')
  })

  it('treats a failure that is not a RepositoryWriteError as a plain save failure', async () => {
    const db = fakeDb(async () => { throw new TypeError('x is not a function') })
    const result = await save(db)
    expect(result).toMatchObject({ ok: false, reason: 'error' })
    expect(result.message).not.toContain('x is not a function')
  })
})
