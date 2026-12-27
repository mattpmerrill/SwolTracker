import { FITNESS_GOALS, DAYS_OF_WEEK, DURATIONS } from '../../../constants/onboardingOptions';
import { FOCUS_RING } from '../../ui/styles';
import { OptionRow, StepHeading } from '../OnboardingShell';

const chip = (selected) => `min-h-12 rounded-control border text-sm font-semibold transition-colors ${FOCUS_RING} ${selected ? 'bg-chalk border-chalk text-ground' : 'border-edge text-chalk hover:bg-raise-2'}`;

export default function TrainingStep({ onboarding }) {
  const {
    fitnessGoals, toggleGoal,
    workoutDays, toggleDay,
    workoutDuration, setWorkoutDuration,
  } = onboarding;

  return (
    <div className="space-y-8">
      <StepHeading title="Your training">Goals, workout days and session length.</StepHeading>

      <div role="group" aria-label="Fitness goals">
        <p className="text-sm font-semibold text-chalk pb-1 border-b border-line">Fitness goals</p>
        {FITNESS_GOALS.map((g) => (
          <OptionRow key={g.id} multiple label={g.label} selected={fitnessGoals.includes(g.id)} onClick={() => toggleGoal(g.id)} />
        ))}
      </div>

      <div role="group" aria-label="Workout days">
        <p className="text-sm font-semibold text-chalk mb-2">Workout days</p>
        <div className="grid grid-cols-7 gap-1">
          {DAYS_OF_WEEK.map((day) => {
            const isSel = workoutDays.includes(day.id);
            return (
              <button key={day.id} type="button" aria-pressed={isSel} onClick={() => toggleDay(day.id)} className={chip(isSel)}>
                {day.label}
              </button>
            );
          })}
        </div>
      </div>

      <div role="group" aria-label="Session length">
        <p className="text-sm font-semibold text-chalk mb-2">Session length</p>
        <div className="grid grid-cols-3 gap-2">
          {DURATIONS.map((dur) => {
            const isSel = workoutDuration === dur.id;
            return (
              <button key={dur.id} type="button" aria-pressed={isSel} onClick={() => setWorkoutDuration(dur.id)} className={`${chip(isSel)} px-4`}>
                {dur.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
