import Button from '../ui/Button';

/**
 * No workout programmed state. The words and which buttons show come from `view`
 * (noWorkoutView in utils/workoutEmptyState.js); this component only draws them.
 */
export function NoWorkoutState({
  view,
  groupLeaderName,
  onPlanProgram,
  onPlanWeek,
  onGoToCurrentWeek,
}) {
  const onPrimary = view.primaryAction === 'plan-program' ? onPlanProgram : onPlanWeek;
  return (
    <div className="py-8">
      <h2 className="type-title text-[32px] text-chalk">{view.heading}</h2>
      <p className="mt-2 text-base text-ash">{view.body}</p>
      {view.variant === 'member' && (
        <p className="mt-4 pt-4 border-t border-line text-sm text-ash">
          <span className="block text-chalk font-semibold">Following {groupLeaderName}&apos;s Program</span>
          Check back later or ask them to generate this week
        </p>
      )}
      <div className="mt-6 flex flex-col gap-2">
        {view.primaryAction && (
          <Button variant="primary" onClick={onPrimary}>{view.primaryLabel}</Button>
        )}
        {view.showBackToCurrent && (
          <Button onClick={onGoToCurrentWeek}>Back to current week</Button>
        )}
      </div>
    </div>
  );
}

/**
 * Rest day state
 */
export function RestDayState() {
  return (
    <div className="py-8">
      <h2 className="type-title text-[32px] text-chalk">Rest day</h2>
      <p className="mt-2 text-base text-ash">Nothing to lift. Muscle is built while you recover.</p>
    </div>
  );
}
