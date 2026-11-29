/**
 * Take a running-week reference out of a piece of text the lifter will read. Pure.
 *
 * Why: a program week is an internal number ("Week 44"). The lifter sees "Week 2 of 4" or dates, so
 * a program name like "Phase 2 Rebuild & Overload: Weeks 13-16", which a model wrote on the first
 * real run, would be the one place the internal number showed.
 *
 * What counts as a reference: the word week, weeks, wk or wks directly followed by a number, a range
 * or a list ("Week 45", "Weeks 13-16", "Wk 13 to 16", "Weeks 13, 14 & 15"), alone or in round or
 * square brackets, with the preposition in front of it ("in", "over", "during", ...). The number
 * must come after the word. A duration is the other way round and stays: "8-Week Base",
 * "4 Week Strength Block". Phases, years and rep schemes ("Phase 2", "5x5") have no week word and
 * stay too. A relative reference such as "Week 1-4" is removed as well: the app shows the position
 * itself, and a name never needs it.
 */

const WEEK_WORD = '(?:weeks?|wks?)\\.?'
const NUMBER = '\\d{1,3}'
const JOIN = '(?:,|-|–|—|&|and|to|through|thru)'
// The lookahead keeps "Week 5x5" and a long number from being read as a week.
const REFERENCE = `\\b${WEEK_WORD}\\s*#?${NUMBER}(?:\\s*${JOIN}\\s*(?:${WEEK_WORD}\\s*)?${NUMBER})*(?![\\dx×])`
const WRAPPED = `[(\\[]\\s*${REFERENCE}\\s*[)\\]]`
const CONNECTORS = 'in|over|during|for|across|throughout|from|through|until|by|at'
const REFERENCE_PATTERN = new RegExp(`(?:\\b(?:${CONNECTORS})\\s+)?(?:${WRAPPED}|${REFERENCE})`, 'gi')

const SEPARATORS = ':;,|/–—\\-'

/**
 * `text` without its week references, tidied: no dangling separator, no double space, and the first
 * letter in capitals again when the reference was at the front ("Week 45 plan" becomes "Plan").
 * Returns the text unchanged when it holds no reference, and '' when nothing else was left.
 */
export function stripWeekReferences(text) {
  if (typeof text !== 'string' || !new RegExp(REFERENCE_PATTERN.source, 'i').test(text)) return text

  const cleaned = text
    .replace(REFERENCE_PATTERN, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?)\]])/g, '$1')
    .replace(new RegExp(`([${SEPARATORS}])(\\s*[${SEPARATORS}])+`, 'g'), '$1')
    .replace(new RegExp(`^[\\s${SEPARATORS}.)\\]]+`), '')
    .replace(new RegExp(`(?:[\\s${SEPARATORS}(\\[&+]|\\band)+$`, 'i'), '')
    .trim()

  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}
