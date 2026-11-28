import { buildTrainingInsights, buildOverloadInsights, deriveOverloadInsights } from './insightsBuilders'

const emptyHistory = (gymId, lookbackWeeks) => ({
  athlete_name: 'Athlete',
  current_week: 1,
  next_week: 2,
  from_week: 1,
  lookback_weeks: lookbackWeeks,
  gym_id: gymId,
  maxes: {},
  weeks: [],
  summary: 'No training history available.',
  programs_context: [],
})

const emptyOverload = (lookbackWeeks) => ({
  recommendations: [],
  byExercise: {},
  lastByExercise: {},
  currentWeek: 1,
  lookbackWeeks,
  summary: 'No overload recommendations right now.',
})

/**
 * Training history + overload insights repository.
 * Thin facade over insightsBuilders — adds null-safe defaults.
 *
 * `options.currentWeek` (the actual current program week) lets the builders
 * bound their queries by week in the database; see buildTrainingInsights.
 */
export function createInsightsRepo(supabase) {
  const getTrainingHistorySummary = async (userId, gymId, lookbackWeeks = 4, options = {}) => {
    const history = await buildTrainingInsights(supabase, userId, gymId, lookbackWeeks, options)
    return history || emptyHistory(gymId, lookbackWeeks)
  }

  const getOverloadRecommendations = async (userId, gymId, lookbackWeeks = 4, options = {}) => {
    const overload = await buildOverloadInsights(supabase, userId, gymId, lookbackWeeks, options)
    return overload || emptyOverload(lookbackWeeks)
  }

  // Both views come from one history fetch: calling the two functions above
  // back to back would run the same six queries twice.
  const getTrainingInsightsBundle = async (userId, gymId, lookbackWeeks = 4, options = {}) => {
    const history = await buildTrainingInsights(supabase, userId, gymId, lookbackWeeks, options)
    if (!history) {
      return { history: emptyHistory(gymId, lookbackWeeks), overload: emptyOverload(lookbackWeeks) }
    }
    return { history, overload: deriveOverloadInsights(history) }
  }

  return {
    getTrainingHistorySummary,
    getOverloadRecommendations,
    getTrainingInsightsBundle,
  }
}
