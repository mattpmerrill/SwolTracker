import { describe, it, expect } from 'vitest'
import { parseGeneratedWeek, parseJsonObject, weekProgramSchema, programDaySchema, restDay } from './programSchema'
import { WEEK_PROGRAM_CASES } from '../../shared/__tests__/week-program-cases'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const squat = { name: 'Barbell Back Squat', sets: 4, reps: '5', percentages: [70, 75, 80, 80] }
const bench = { name: 'Barbell Bench Press', sets: 3, reps: '8' }

// Monday and Thursday train, the rest are rest days.
function week(over = {}) {
  return {
    ...Object.fromEntries(DAYS.map((d) => [d, restDay()])),
    Monday: { focus: 'Lower', exercises: [squat] },
    Thursday: { focus: 'Upper', exercises: [bench] },
    ...over,
  }
}

describe('weekProgramSchema parity with the MCP WeekProgramSchema', () => {
  // The MCP side runs the same cases in mcp/src/__tests__/week-program-parity.test.ts.
  it.each(WEEK_PROGRAM_CASES.map((c) => [c.name, c]))('%s', (_name, c) => {
    expect(weekProgramSchema.safeParse(c.week).success).toBe(c.valid)
  })

  it('does not throw on malformed blocks (zod 4 can run the day refinement on a bad child)', () => {
    for (const blocks of ['forge', [null], [{ exercise_indexes: 5 }], [{ id: 'a', exercise_indexes: [0, {}] }]]) {
      const day = { focus: 'x', exercises: [squat], blocks }
      expect(() => programDaySchema.safeParse(day)).not.toThrow()
      expect(programDaySchema.safeParse(day).success).toBe(false)
    }
  })

  it('strips unknown keys like the MCP schema, so the parsed copy is what gets stored', () => {
    const parsed = weekProgramSchema.parse(week({ Monday: { focus: 'x', surprise: 1, exercises: [{ ...squat, extra: true }] } }))
    expect(parsed.Monday).toEqual({ focus: 'x', exercises: [squat] })
  })
})

describe('parseGeneratedWeek', () => {
  const reply = JSON.stringify(week())

  it('accepts a clean reply and returns the week', () => {
    const result = parseGeneratedWeek(reply)
    expect(result).toEqual({ ok: true, week: week(), filledRestDays: [] })
  })

  it('reports an empty reply, whatever the input type', () => {
    for (const input of ['', '   \n', '```json\n```', null, undefined, 42]) {
      expect(parseGeneratedWeek(input)).toMatchObject({ ok: false, reason: 'empty' })
    }
  })

  it('strips code fences and prose around the object', () => {
    expect(parseGeneratedWeek('```json\n' + reply + '\n```').ok).toBe(true)
    expect(parseGeneratedWeek('Here is your week:\n```\n' + reply + '\n```\nEnjoy!').ok).toBe(true)
    expect(parseGeneratedWeek('  ' + reply + '  ').ok).toBe(true)
  })

  it('reports text without an object as not_json', () => {
    for (const input of ['Sorry, I cannot do that.', '[1, 2, 3]', '} {']) {
      expect(parseGeneratedWeek(input)).toMatchObject({ ok: false, reason: 'not_json' })
    }
  })

  it('reports broken JSON as not_json with the parser message', () => {
    const result = parseGeneratedWeek(reply.slice(0, -20) + '}')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('not_json')
    expect(result.issues).toHaveLength(1)
    expect(result.issues[0]).toMatch(/not valid JSON/)
  })

  it.each(['week1', 'week', 'Week 3', 'WEEK_2', 'week-4'])('unwraps a single "%s" wrapper', (key) => {
    const result = parseGeneratedWeek(JSON.stringify({ [key]: week() }))
    expect(result).toEqual({ ok: true, week: week(), filledRestDays: [] })
  })

  it('does not unwrap two weeks, or a wrapper that is not an object', () => {
    const two = parseGeneratedWeek(JSON.stringify({ week1: week(), week2: week() }))
    expect(two).toMatchObject({ ok: false, reason: 'invalid' })
    const notObject = parseGeneratedWeek(JSON.stringify({ week1: [week()] }))
    expect(notObject).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('does not treat a lone day key as a wrapper', () => {
    const result = parseGeneratedWeek(JSON.stringify({ Monday: { focus: 'Lower', exercises: [squat] } }))
    expect(result.ok).toBe(true)
    expect(result.filledRestDays).toEqual(DAYS.slice(1))
  })

  it('fills a missing day and a null day with the app rest day and lists them in week order', () => {
    const raw = week()
    delete raw.Sunday
    delete raw.Wednesday
    raw.Friday = null
    const result = parseGeneratedWeek(JSON.stringify(raw))
    expect(result.ok).toBe(true)
    expect(result.filledRestDays).toEqual(['Wednesday', 'Friday', 'Sunday'])
    expect(result.week.Friday).toEqual({ focus: 'Rest Day', exercises: [] })
    expect(result.week.Sunday).toEqual({ focus: 'Rest Day', exercises: [] })
  })

  it('does not list a rest day the model wrote itself', () => {
    expect(parseGeneratedWeek(reply).filledRestDays).toEqual([])
  })

  describe('trainingDays', () => {
    it('passes when every training day has exercises', () => {
      expect(parseGeneratedWeek(reply, { trainingDays: ['Monday', 'Thursday'] }).ok).toBe(true)
    })

    it.each([
      ['a rest day written by the model', week({ Thursday: restDay() })],
      ['a null day', week({ Thursday: null })],
      ['an empty exercises list', week({ Thursday: { focus: 'Upper', exercises: [] } })],
    ])('reports %s on a training day', (_label, raw) => {
      const result = parseGeneratedWeek(JSON.stringify(raw), { trainingDays: ['Monday', 'Thursday'] })
      expect(result).toMatchObject({ ok: false, reason: 'missing_training_day' })
      expect(result.issues).toEqual(['Thursday: has no exercises, but this lifter trains on Thursday'])
    })

    it('checks the shape before the training days', () => {
      // A day without an exercises list is a shape error, so it is not reported as a missing day.
      const result = parseGeneratedWeek(JSON.stringify(week({ Thursday: { focus: 'Upper' } })), { trainingDays: ['Monday', 'Thursday'] })
      expect(result).toMatchObject({ ok: false, reason: 'invalid' })
      expect(result.issues).toEqual(['Thursday.exercises: must be a list of exercises (use [] for a rest day)'])
    })

    it('reports lowercase day keys as an unrecognized key, not as an empty training day', () => {
      const { Monday, ...rest } = week()
      const result = parseGeneratedWeek(JSON.stringify({ ...rest, monday: Monday }), { trainingDays: ['Monday', 'Thursday'] })
      expect(result).toMatchObject({ ok: false, reason: 'invalid' })
      expect(result.issues).toHaveLength(1)
      expect(result.issues[0]).toMatch(/^<root>: .*"monday"/)
      expect(result.issues.join('\n')).not.toMatch(/has no exercises/)
    })

    it('reports the empty training day once the shape is right', () => {
      const { Monday, ...rest } = week()
      const lower = parseGeneratedWeek(JSON.stringify({ ...rest, monday: Monday }), { trainingDays: ['Monday'] })
      expect(lower.reason).toBe('invalid')
      const fixed = parseGeneratedWeek(JSON.stringify(week({ Monday: restDay() })), { trainingDays: ['Monday'] })
      expect(fixed).toMatchObject({ ok: false, reason: 'missing_training_day' })
    })

    it('reports a day dropped from the reply and caps the lines at 5', () => {
      const raw = week()
      delete raw.Thursday
      const result = parseGeneratedWeek(JSON.stringify(raw), { trainingDays: DAYS })
      expect(result.reason).toBe('missing_training_day')
      expect(result.issues).toHaveLength(5)
      expect(result.issues[0]).toMatch(/^Tuesday:/)
    })

    it('ignores unknown names, and matches names case-insensitively', () => {
      expect(parseGeneratedWeek(reply, { trainingDays: ['Funday', 42, null] }).ok).toBe(true)
      expect(parseGeneratedWeek(reply, { trainingDays: ['friday'] })).toMatchObject({ reason: 'missing_training_day' })
    })

    it('is off when not given, or given something that is not a list', () => {
      expect(parseGeneratedWeek(reply).ok).toBe(true)
      expect(parseGeneratedWeek(reply, null).ok).toBe(true)
      expect(parseGeneratedWeek(reply, { trainingDays: 'Friday' }).ok).toBe(true)
    })
  })

  describe('rules are reported, not repaired', () => {
    it('does not truncate a long reps string', () => {
      const result = parseGeneratedWeek(JSON.stringify(week({ Monday: { focus: 'x', exercises: [{ ...squat, reps: 'x'.repeat(60) }] } })))
      expect(result).toMatchObject({ ok: false, reason: 'invalid' })
      expect(result.issues).toEqual(['Monday.exercises.0.reps: must be at most 16 characters; put warm-up schemes and cues in note'])
    })

    it('does not coerce "3" to 3', () => {
      const result = parseGeneratedWeek(JSON.stringify(week({ Monday: { focus: 'x', exercises: [{ ...squat, sets: '3' }] } })))
      expect(result.ok).toBe(false)
      expect(result.issues).toEqual(['Monday.exercises.0.sets: must be a whole number from 1 to 20'])
    })

    it('does not coerce a numeric reps value to text', () => {
      const result = parseGeneratedWeek(JSON.stringify(week({ Monday: { focus: 'x', exercises: [{ ...squat, reps: 5 }] } })))
      expect(result.issues).toEqual(['Monday.exercises.0.reps: must be text such as "8-10" (a number is not accepted)'])
    })

    it('reports a day with no exercises list', () => {
      const result = parseGeneratedWeek(JSON.stringify(week({ Monday: { focus: 'Lower' } })))
      expect(result.reason).toBe('invalid')
      expect(result.issues).toEqual(['Monday.exercises: must be a list of exercises (use [] for a rest day)'])
    })

    it('reports a day that is not an object', () => {
      const result = parseGeneratedWeek(JSON.stringify(week({ Monday: 'Lower body' })))
      expect(result.issues).toEqual(['Monday: must be an object with focus and exercises'])
    })

    it('reports unknown day keys, including lowercase ones', () => {
      const result = parseGeneratedWeek(JSON.stringify({ ...week(), funday: restDay() }))
      expect(result.reason).toBe('invalid')
      expect(result.issues[0]).toMatch(/^<root>: .*funday/)
    })

    it('reports block problems with the block path', () => {
      const raw = week({
        Monday: { focus: 'x', exercises: [squat], blocks: [{ id: 'forge', type: 'amrap', title: 'Forge', time_cap_min: 12, exercise_indexes: [3], rounds: 2 }] },
      })
      const result = parseGeneratedWeek(JSON.stringify(raw))
      expect(result.issues).toEqual([
        'Monday.blocks.0.rounds: rounds is for_time only',
        'Monday.blocks.0.exercise_indexes: index 3 is past the end of exercises (1)',
      ])
    })

    it('keeps at most 5 issue lines, each "path: message"', () => {
      const bad = Array.from({ length: 8 }, () => ({ ...squat, reps: 'x'.repeat(30) }))
      const result = parseGeneratedWeek(JSON.stringify(week({ Monday: { focus: 'x', exercises: bad } })))
      expect(result.issues).toHaveLength(5)
      for (const line of result.issues) expect(line).toMatch(/^Monday\.exercises\.\d\.reps: /)
    })
  })

  it('never throws on odd input', () => {
    for (const input of ['{}', '{"a":', '{"Monday":null}', '{"week1":null}', '{"":{}}', '```', '{', '}{']) {
      expect(() => parseGeneratedWeek(input, { trainingDays: ['Monday'] })).not.toThrow()
    }
  })
})

// The one reader the week parser and the outline parser (programGeneration.js) share.
describe('parseJsonObject', () => {
  it('reads an object out of fences and prose', () => {
    expect(parseJsonObject('Here:\n```json\n{"a": 1}\n```\nDone.')).toEqual({ value: { a: 1 } })
  })

  it.each([
    [undefined, 'empty'],
    ['  ```  ', 'empty'],
    ['no braces here', 'not_json'],
    ['{"a":', 'not_json'],
    ['}{', 'not_json'],
  ])('reports %j as %s', (input, error) => {
    const result = parseJsonObject(input)
    expect(result.error).toBe(error)
    expect(result.issues).toHaveLength(1)
  })
})
