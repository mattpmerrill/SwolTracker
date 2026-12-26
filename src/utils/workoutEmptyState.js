/**
 * What the body of the workout screen shows for the viewed day.
 *  'none'    the week has no saved program
 *  'workout' the day has a workout
 *  'rest'    the day is marked "Rest Day", or is missing from a saved week
 * A saved week can list only its training days (the old onboarding generator wrote rest days
 * implicitly), so an absent day is a rest day, not an empty page.
 */
export function dayBodyKind({ hasWorkoutProgrammed, todayWorkout }) {
  if (!hasWorkoutProgrammed) return 'none';
  if (!todayWorkout || todayWorkout.focus === 'Rest Day') return 'rest';
  return 'workout';
}

/**
 * Copy and actions for "this week has no workout".
 *  member         follows a leader's program: waits for the leader, nothing to do
 *  first-program  an owner with no program in any week: one button to the whole-program builder
 *  plan-week      an owner who has other weeks: plan a single week
 * There is no tip block: a lifter who has logged nothing is not told they are making progress.
 */
export function noWorkoutView({
  groupRole,
  hasAnyProgram,
  isViewingCurrentWeek,
  weekRange = '',
  groupLeaderName = '',
}) {
  const when = weekRange || 'this week';
  const showBackToCurrent = !isViewingCurrentWeek;

  if (groupRole === 'member') {
    return {
      variant: 'member',
      heading: 'No Workout Planned Yet!',
      body: `Nothing is planned for ${when} yet. Waiting for ${groupLeaderName} to plan it.`,
      primaryAction: null,
      primaryLabel: null,
      showBackToCurrent,
      showTip: false,
    };
  }

  if (!hasAnyProgram) {
    return {
      variant: 'first-program',
      heading: 'Build your first program',
      body: 'Choose your goals and training days and SwolTracker plans your first weeks, ready to start today.',
      primaryAction: 'plan-program',
      primaryLabel: 'Build my first program',
      showBackToCurrent,
      showTip: false,
    };
  }

  return {
    variant: 'plan-week',
    heading: 'No Workout Planned Yet!',
    body: `Nothing is planned for ${when} yet.`,
    primaryAction: 'plan-week',
    primaryLabel: 'Plan this week',
    showBackToCurrent,
    showTip: false,
  };
}
