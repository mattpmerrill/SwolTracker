import { describeVariety, findCopiedWeeks, scoreProgramVariety } from '../../shared/program-variety'
import {
  buildOutlinePrompt,
  buildShortOutline,
  buildWeekPrompt,
  isShortProgram,
  parseOutline,
  programContextSchema,
  resolveGoal,
  trackedLifts,
  validateOutline,
} from './programGeneration'
import { parseGeneratedWeek, weekProgramSchema } from './programSchema'
import { programBriefSchema } from './programBrief'
import { isNetworkError, WRITE_ERROR_KIND } from './writeErrors'

/**
 * The next-program pipeline: an outline, then the weeks one request each, then the checks, then one
 * atomic save. Plain async functions. The model call is injected (`llm`), so tests run with a script
 * and no network; nothing here touches React, a timer or the database except `saveGeneratedProgram`,
 * which goes through `db.createProgramCycle`.
 *
 * Expected failures are results, never exceptions: `{ ok: false, reason, message, ... }` with a
 * sentence fit for the lifter. What comes back from a failed run is enough to resume it
 * (`resume: { outline, weeks, filledRestDays }`), so a retry only generates what is missing.
 *
 * Request budget. A week gets at most 2 requests (the first and one retry). A copied week may get
 * one more (the fix), so 3 at the very most. A whole run is also capped: every request it needs once
 * (the outline unless it is skipped, one per missing week) plus SPARE_REQUESTS shared by all retries
 * and copy fixes. The cap exists so a model that keeps failing cannot burn the daily allowances
 * (20 outlines, 80 weeks) on one click; when it is used up the run stops with the weeks it has and
 * the lifter can try again, which starts a new run.
 */

/** Weeks written at the same time (week 1 goes first and alone: the others are written from it). */
export const WEEK_CONCURRENCY = 2

/** Requests a run may spend beyond one per outline and week: retries and copied-week fixes, shared. */
export const SPARE_REQUESTS = 4

/** The most requests one run may send. `plannedRequests`: the outline (if any) plus the missing weeks. */
export const requestCapFor = (plannedRequests) => plannedRequests + SPARE_REQUESTS

// A week is asked for at most twice per run: the first try and one retry.
const ATTEMPTS_PER_WEEK = 2
const ATTEMPTS_PER_OUTLINE = 2

// ---------------------------------------------------------------------------------------------
// Failures: from an error the model call threw, or a reply that did not pass
// ---------------------------------------------------------------------------------------------

const TRUNCATED_HINT =
  'Your previous reply was cut off before it finished. Write a shorter reply this time: notes under 120 characters, leave out muscleGroups, and at most 6 exercises per training day.'
const EMPTY_HINT = 'Your previous reply was empty. Reply with the JSON object and nothing else.'

const CANCELLED = { reason: 'cancelled', retryable: false }

/**
 * Sort an error from the model call (from generateWithLlm, or the abort made here) into a reason
 * and whether one more try is worth it. Never retried: a cancel, the daily allowance (it stays used
 * up until tomorrow) and a rejected session or key (the same request fails the same way).
 */
export function classifyLlmFailure(error, signal) {
  if (signal?.aborted || error?.name === 'AbortError') return CANCELLED
  const type = error?.errorType
  if (type === 'daily_limit') return { reason: 'daily_limit', retryable: false, serverMessage: String(error.message || '') }
  if (error?.status === 401) return { reason: 'error', retryable: false, signedOut: true }
  if (type === 'invalid_key') return { reason: 'error', retryable: false, serverMessage: String(error.message || '') }
  if (error?.code === 'llm_truncated' || type === 'output_truncated') {
    return { reason: 'truncated', retryable: true, retryIssues: [TRUNCATED_HINT] }
  }
  if (error?.code === 'llm_empty' || type === 'output_empty') {
    return { reason: 'empty', retryable: true, retryIssues: [EMPTY_HINT] }
  }
  if (type === 'timeout') return { reason: 'timeout', retryable: true }
  // The browser's own failure text is on originalError; the thrown message is already a friendly sentence.
  if (isNetworkError(error?.originalError ?? error)) return { reason: 'network', retryable: true }
  return { reason: 'error', retryable: true }
}

const failureFromParse = (parsed) => ({
  reason: parsed.reason === 'empty' ? 'empty' : 'invalid',
  retryable: true,
  issues: parsed.issues,
})

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1)

/** The sentence for the lifter. `what` is "the outline" or "week 3". */
function failureMessage(failure, what) {
  switch (failure.reason) {
    case 'cancelled':
      return 'Stopped. Nothing was saved.'
    case 'daily_limit':
      return failure.serverMessage || 'You have used today\'s AI allowance. Try again tomorrow.'
    case 'truncated':
      return `The AI ran out of room while writing ${what}. Try again.`
    case 'empty':
      return `The AI sent back nothing for ${what}. Try again.`
    case 'invalid':
      return `${capitalize(what)} did not come out right, even on a second try. Try again.`
    case 'network':
      return `Could not reach the server while writing ${what}. Check your connection and try again.`
    case 'timeout':
      return `The AI took too long on ${what}. Try again.`
    default:
      if (failure.signedOut) return 'Your session expired. Sign in again, then try again.'
      if (failure.capped) return 'Stopped after too many failed attempts, to keep your daily AI allowance. Try again in a moment.'
      return failure.serverMessage || `Something went wrong while writing ${what}. Try again.`
  }
}

// ---------------------------------------------------------------------------------------------
// One run: counts requests, enforces the cap, honors the abort signal
// ---------------------------------------------------------------------------------------------

// Rejects when the signal fires, so a cancel does not wait for a request that may take 90 seconds.
// The request itself cannot be recalled (generateWithLlm has no signal); its reply is dropped.
function raceAbort(promise, signal) {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

function createRun({ llm, signal, cap }) {
  const usage = { requests: 0, promptTokens: 0, completionTokens: 0 }

  const ask = async (requestType, { systemPrompt, userPrompt }) => {
    if (signal?.aborted) return { ok: false, failure: CANCELLED }
    if (usage.requests >= cap) return { ok: false, failure: { reason: 'error', retryable: false, capped: true } }
    usage.requests += 1
    try {
      const reply = await raceAbort(Promise.resolve(llm(requestType, systemPrompt, userPrompt)), signal)
      usage.promptTokens += Number(reply?.usage?.prompt_tokens) || 0
      usage.completionTokens += Number(reply?.usage?.completion_tokens) || 0
      return { ok: true, content: typeof reply?.content === 'string' ? reply.content : '' }
    } catch (error) {
      return { ok: false, failure: classifyLlmFailure(error, signal) }
    }
  }

  return { ask, usage }
}

/**
 * Send one prompt, parse the reply, and try again once with what was wrong. `prompt(retryIssues)`
 * builds the request; `parse(text)` returns `{ ok: true, ... }` or `{ ok: false, reason, issues }`.
 */
async function requestParsed(run, { requestType, prompt, parse, attempts }) {
  let retryIssues = null
  let failure = null
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const reply = await run.ask(requestType, prompt(retryIssues))
    if (!reply.ok) {
      // The cap says nothing about why the first try failed; keep that reason.
      if (reply.failure.capped && failure) break
      failure = reply.failure
      if (!failure.retryable) break
      retryIssues = failure.retryIssues ?? null
      continue
    }
    const parsed = parse(reply.content)
    if (parsed.ok) return { ok: true, parsed }
    failure = failureFromParse(parsed)
    retryIssues = parsed.issues
  }
  return { ok: false, failure }
}

function requestWeek(run, { brief, context, outline, weekIndex, templateWeek, avoidCopyOf, attempts = ATTEMPTS_PER_WEEK }) {
  return requestParsed(run, {
    requestType: 'program_week',
    attempts,
    prompt: (retryIssues) => buildWeekPrompt({ brief, context, outline, weekIndex, templateWeek, retryIssues, avoidCopyOf }),
    parse: (text) => parseGeneratedWeek(text, { trainingDays: context.trainingDays }),
  })
}

// ---------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------

const inputFailure = (message, issues) => ({
  ok: false,
  stage: 'input',
  reason: 'invalid',
  message,
  issues,
  weeksDone: [],
})

function readInput(rawBrief, rawContext) {
  const brief = programBriefSchema.safeParse(rawBrief)
  if (!brief.success) {
    const issues = brief.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
    return { failure: inputFailure(`The request is not valid: ${brief.error.issues[0]?.message ?? 'check it and try again'}.`, issues) }
  }
  const context = programContextSchema.safeParse(rawContext)
  if (!context.success) {
    const issues = context.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
    return { failure: inputFailure('The lifter data could not be read, so nothing was generated.', issues) }
  }
  return { brief: brief.data, context: context.data }
}

// ---------------------------------------------------------------------------------------------
// The checks after the weeks are written
// ---------------------------------------------------------------------------------------------

/**
 * How different the weeks are from the previous program, and which weeks repeat the week before.
 * Used by `generateProgram`, and by the UI after a week was redone.
 * `copiedWeeks` are 0-based indexes; `varietyText` is `describeVariety`'s { level, headline, detail }.
 */
export function assessProgram({ context, weeks }) {
  const variety = scoreProgramVariety({
    previousWeeks: context.previousProgram?.weeks ?? [],
    nextWeeks: weeks,
    mainLifts: trackedLifts(context),
  })
  return { variety, varietyText: describeVariety(variety), copiedWeeks: findCopiedWeeks(weeks) }
}

// ---------------------------------------------------------------------------------------------
// generateProgram
// ---------------------------------------------------------------------------------------------

/**
 * Write a whole program. Saves nothing.
 *
 * @param {object} args
 * @param {object} args.brief the lifter's request (programBriefSchema; validated here)
 * @param {object} args.context the lifter's data (programContextSchema; validated here)
 * @param {(requestType: 'program_outline' | 'program_week', systemPrompt: string, userPrompt: string) => Promise<{ content: string, usage?: { prompt_tokens?: number, completion_tokens?: number } }>} args.llm
 *   one model call; the real one wraps generateWithLlm and throws its errors as they are
 * @param {(event: { stage: 'outline' | 'week' | 'checking', weeksDone: number, weekCount: number, label: string }) => void} [args.onProgress]
 * @param {AbortSignal} [args.signal] stops new requests and ends the run with reason 'cancelled'
 * @param {{ outline?: object, weeks?: Array<object | null>, filledRestDays?: string[][] }} [args.resume]
 *   what a failed run returned (`outline`, `weeksDone`, `filledRestDays`); only the missing parts are generated
 * @returns {Promise<object>} on success `{ ok: true, program: { name, goal, weeks }, outline, variety, varietyText,
 *   copiedWeeks, regeneratedWeeks, filledRestDays, usage }`; otherwise `{ ok: false, stage, weekIndex?, reason, message,
 *   issues?, weeksDone, filledRestDays, outline?, usage }`. `weeksDone` has one entry per week, null where it is missing.
 */
export async function generateProgram({ brief: rawBrief, context: rawContext, llm, onProgress, signal, resume = null }) {
  const input = readInput(rawBrief, rawContext)
  if (input.failure) return input.failure
  const { brief, context } = input
  const { weekCount } = brief
  const trainingDays = context.trainingDays
  const emit = (stage, weeksDone, label) => onProgress?.({ stage, weeksDone, weekCount, label })

  const weeks = Array(weekCount).fill(null)
  const filledRestDays = Array.from({ length: weekCount }, () => [])
  const doneCount = () => weeks.filter(Boolean).length

  // A short program's outline is made in code, so it needs no request and is never taken from `resume`.
  let outline = null
  let outlineIsResumed = false
  if (isShortProgram(brief)) {
    outline = buildShortOutline(brief, context)
  } else if (resume?.outline) {
    const checked = validateOutline(resume.outline, { weekCount, trainingDays, direction: brief.direction, fallbackGoal: resolveGoal(brief, context) })
    if (checked.ok) {
      outline = checked.outline
      outlineIsResumed = true
    }
  }
  // Weeks written from an outline that is gone would not follow the new one.
  if (outline && Array.isArray(resume?.weeks)) {
    resume.weeks.slice(0, weekCount).forEach((week, i) => {
      const checked = week ? weekProgramSchema.safeParse(week) : null
      if (!checked?.success) return
      weeks[i] = checked.data
      filledRestDays[i] = Array.isArray(resume.filledRestDays?.[i]) ? resume.filledRestDays[i] : []
    })
  }

  const planned = (outline ? 0 : 1) + weeks.filter((week) => !week).length
  const run = createRun({ llm, signal, cap: requestCapFor(planned) })

  const stop = (stage, failure, what, weekIndex) => {
    const kept = doneCount() > 0 && failure.reason !== 'cancelled' ? ' The weeks that worked are kept.' : ''
    return {
      ok: false,
      stage,
      ...(weekIndex === undefined ? {} : { weekIndex }),
      reason: failure.reason,
      message: `${failureMessage(failure, what)}${kept}`,
      ...(failure.issues ? { issues: failure.issues } : {}),
      weeksDone: [...weeks],
      filledRestDays,
      ...(outline ? { outline } : {}),
      usage: { ...run.usage },
    }
  }

  // 1. The outline
  if (!outline) {
    const options = { weekCount, trainingDays, direction: brief.direction, fallbackGoal: resolveGoal(brief, context) }
    const result = await requestParsed(run, {
      requestType: 'program_outline',
      attempts: ATTEMPTS_PER_OUTLINE,
      prompt: (retryIssues) => buildOutlinePrompt(brief, context, { retryIssues }),
      parse: (text) => parseOutline(text, options),
    })
    if (!result.ok) return stop('outline', result.failure, 'the outline')
    outline = result.parsed.outline
  }
  if (!outlineIsResumed) emit('outline', doneCount(), `Planned: ${outline.name}`)

  // 2. Week 1 alone, then the rest two at a time, all written from week 1.
  const write = async (weekIndex) => {
    const result = await requestWeek(run, { brief, context, outline, weekIndex, templateWeek: weekIndex === 0 ? null : weeks[0] })
    if (!result.ok) return { failure: { ...result.failure, weekIndex } }
    weeks[weekIndex] = result.parsed.week
    filledRestDays[weekIndex] = result.parsed.filledRestDays
    emit('week', doneCount(), `Week ${weekIndex + 1} of ${weekCount} ready`)
    return {}
  }

  const missing = weeks.map((week, i) => (week ? -1 : i)).filter((i) => i >= 0)
  if (missing[0] === 0) {
    const first = await write(0)
    if (first.failure) return stop('week', first.failure, 'week 1', 0)
    missing.shift()
  }

  // The first failure stops new weeks from starting. Weeks already in flight finish and are kept.
  let failure = null
  const queue = [...missing]
  const worker = async () => {
    while (!failure && queue.length > 0 && !signal?.aborted) {
      const weekIndex = queue.shift()
      const result = await write(weekIndex)
      if (result.failure && !failure) failure = result.failure
    }
  }
  await Promise.all(Array.from({ length: Math.min(WEEK_CONCURRENCY, queue.length) }, worker))

  if (failure) return stop('week', failure, `week ${failure.weekIndex + 1}`, failure.weekIndex)
  if (doneCount() < weekCount) return stop('week', CANCELLED, '', weeks.findIndex((week) => !week))

  // 3. Copied weeks get one more try each; anything still copied is reported, not hidden.
  const regeneratedWeeks = []
  for (const weekIndex of findCopiedWeeks(weeks)) {
    // Fixing an earlier week can change what this one is compared with.
    if (!findCopiedWeeks(weeks).includes(weekIndex)) continue
    const result = await requestWeek(run, {
      brief,
      context,
      outline,
      weekIndex,
      templateWeek: weeks[0],
      avoidCopyOf: weeks[weekIndex - 1],
      attempts: 1,
    })
    if (result.ok) {
      weeks[weekIndex] = result.parsed.week
      filledRestDays[weekIndex] = result.parsed.filledRestDays
      // A week that came back as the same copy again was not fixed; it stays in `copiedWeeks`.
      if (!findCopiedWeeks(weeks).includes(weekIndex)) regeneratedWeeks.push(weekIndex)
      continue
    }
    if (result.failure.reason === 'cancelled') return stop('checking', result.failure, '')
    // A copied week the model could not improve is still a usable week; the lifter is told it repeats.
    if (result.failure.reason === 'daily_limit' || result.failure.capped) break
  }

  const assessment = assessProgram({ context, weeks })
  emit('checking', weekCount, 'Checked the weeks against each other and your last program')

  return {
    ok: true,
    program: { name: outline.name, goal: outline.goal, weeks },
    outline,
    ...assessment,
    regeneratedWeeks,
    filledRestDays,
    usage: { ...run.usage },
  }
}

// ---------------------------------------------------------------------------------------------
// regenerateWeek
// ---------------------------------------------------------------------------------------------

/**
 * Write one week again ("redo this week"). The lifter did not like the week, so the old one is shown
 * to the model as a week not to repeat. Same validation and retry rule as in `generateProgram`: at
 * most 2 requests. Saves nothing and does not touch `weeks`.
 *
 * @param {object} args `brief`, `context`, `llm`, `signal` as in `generateProgram`; `outline` and `weeks`
 *   (one entry per week) from its result; `weekIndex` 0-based
 * @returns {Promise<{ ok: true, week: object, filledRestDays: string[], usage: object }
 *   | { ok: false, stage: 'week' | 'input', weekIndex?: number, reason: string, message: string, issues?: string[], usage?: object }>}
 */
export async function regenerateWeek({ brief: rawBrief, context: rawContext, outline: rawOutline, weeks, weekIndex, llm, signal }) {
  const input = readInput(rawBrief, rawContext)
  if (input.failure) return input.failure
  const { brief, context } = input

  if (!Number.isInteger(weekIndex) || weekIndex < 0 || weekIndex >= brief.weekCount) {
    return inputFailure('That week is not part of this program.', [`weekIndex: ${String(weekIndex)} is outside 0 to ${brief.weekCount - 1}`])
  }
  let outline
  if (isShortProgram(brief)) {
    outline = buildShortOutline(brief, context)
  } else {
    const checked = validateOutline(rawOutline, {
      weekCount: brief.weekCount,
      trainingDays: context.trainingDays,
      direction: brief.direction,
      fallbackGoal: resolveGoal(brief, context),
    })
    if (!checked.ok) return inputFailure('The program outline is missing, so this week cannot be redone.', checked.issues)
    outline = checked.outline
  }

  const existing = Array.isArray(weeks) ? weeks : []
  const run = createRun({ llm, signal, cap: ATTEMPTS_PER_WEEK })
  const result = await requestWeek(run, {
    brief,
    context,
    outline,
    weekIndex,
    templateWeek: weekIndex > 0 ? (existing[0] ?? null) : null,
    avoidCopyOf: existing[weekIndex] ?? null,
  })
  if (!result.ok) {
    return {
      ok: false,
      stage: 'week',
      weekIndex,
      reason: result.failure.reason,
      message: failureMessage(result.failure, `week ${weekIndex + 1}`),
      ...(result.failure.issues ? { issues: result.failure.issues } : {}),
      usage: { ...run.usage },
    }
  }
  return { ok: true, week: result.parsed.week, filledRestDays: result.parsed.filledRestDays, usage: { ...run.usage } }
}

// ---------------------------------------------------------------------------------------------
// saveGeneratedProgram
// ---------------------------------------------------------------------------------------------

const saveFailure = (reason, message, error) => ({ ok: false, reason, message, ...(error ? { error } : {}) })

// 42501 not the gym owner; 22023 the server's own validation, with a message that is safe to show;
// 23P01 the exclusion constraint on overlapping cycles.
function saveFailureFor(error) {
  const kind = error?.kind
  if (kind === WRITE_ERROR_KIND.NETWORK) {
    return saveFailure('network', 'Could not reach the server, so nothing was saved. Check your connection and try again.', error)
  }
  if (kind === WRITE_ERROR_KIND.AUTH) {
    return saveFailure('session_expired', 'Your session expired, so nothing was saved. Sign in again and save the program.', error)
  }
  if (error?.code === '42501') {
    return saveFailure('not_owner', 'Only the owner of this gym can replace its program, so nothing was saved. Ask the group leader to do it.', error)
  }
  if (error?.code === '22023') {
    return saveFailure('rejected', `The server did not accept this program, so nothing was saved: ${error.message}`, error)
  }
  if (error?.code === '23P01') {
    return saveFailure('overlap', 'These weeks overlap another saved program, so nothing was saved. Try again.', error)
  }
  return saveFailure('error', 'Could not save the program. Nothing was saved. Try again.', error)
}

/**
 * Save a generated program as one cycle, in one transaction (`db.createProgramCycle`), or not at all.
 * A partial program cannot be saved: the number of weeks must equal the brief's `weekCount` and every
 * week must pass `weekProgramSchema`. The schema's parsed copy is what is sent.
 *
 * @returns {Promise<{ ok: true, cycle: object } | { ok: false, reason: 'invalid_program' | 'network' | 'session_expired' | 'not_owner' | 'rejected' | 'overlap' | 'error', message: string, error?: Error }>}
 *   `error` is the underlying failure, for the caller's error log (not for the lifter).
 */
export async function saveGeneratedProgram({ db, gymId, brief: rawBrief, program }) {
  const parsedBrief = programBriefSchema.safeParse(rawBrief)
  if (!parsedBrief.success) return saveFailure('invalid_program', 'The request is not valid, so nothing was saved.')
  const brief = parsedBrief.data
  if (!gymId) return saveFailure('invalid_program', 'There is no gym to save this program to, so nothing was saved.')

  const name = typeof program?.name === 'string' ? program.name.trim() : ''
  if (!name) return saveFailure('invalid_program', 'The program has no name, so nothing was saved.')
  const weeks = Array.isArray(program?.weeks) ? program.weeks : []
  if (weeks.length !== brief.weekCount) {
    return saveFailure('invalid_program', `The program has ${weeks.length} of ${brief.weekCount} weeks, so nothing was saved.`)
  }
  const checked = weeks.map((week) => weekProgramSchema.safeParse(week))
  const bad = checked.findIndex((result) => !result.success)
  if (bad !== -1) return saveFailure('invalid_program', `Week ${bad + 1} is not a complete week, so nothing was saved.`)

  try {
    const cycle = await db.createProgramCycle({
      gymId,
      name,
      goal: typeof program.goal === 'string' && program.goal.trim() ? program.goal.trim() : null,
      startWeek: brief.startWeek,
      weeks: checked.map((result) => result.data),
      source: 'app',
      aiNotes: brief.notes || null,
    })
    return { ok: true, cycle }
  } catch (error) {
    return saveFailureFor(error)
  }
}
