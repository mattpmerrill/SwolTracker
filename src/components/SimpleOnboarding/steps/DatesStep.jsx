import { FIELD, FOCUS_RING } from '../../ui/styles';
import { formatCalendarDate, parseCalendarDate } from '../../../utils/date';
import { StepHeading } from '../OnboardingShell';
import { FITNESS_GOALS } from '../../../constants/onboardingOptions';

export default function DatesStep({ onboarding }) {
  const {
    programStartDate, setProgramStartDate,
    displayName, fitnessGoals, workoutDays, workoutDuration, equipment,
  } = onboarding;

  const today = formatCalendarDate(new Date());
  const selectedDate = parseCalendarDate(programStartDate);
  const formattedDate = selectedDate.toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });

  const setNextMonday = () => {
    const nextMonday = new Date();
    nextMonday.setDate(nextMonday.getDate() + ((1 + 7 - nextMonday.getDay()) % 7 || 7));
    setProgramStartDate(formatCalendarDate(nextMonday));
  };

  const quickPick = `min-h-11 px-4 rounded-full border text-sm font-semibold transition-colors ${FOCUS_RING}`;

  return (
    <div className="space-y-8">
      <StepHeading title="Start date">Pick the first day of week 1. You can start now or wait.</StepHeading>

      <div className="space-y-3">
        <input
          type="date"
          aria-label="Start date"
          value={programStartDate}
          min={today}
          onChange={(e) => setProgramStartDate(e.target.value)}
          className={`${FIELD} [color-scheme:dark]`}
        />
        <p className="text-base text-chalk">Week 1 begins {formattedDate}.</p>
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={programStartDate === today}
            onClick={() => setProgramStartDate(today)}
            className={`${quickPick} ${programStartDate === today ? 'bg-chalk border-chalk text-ground' : 'border-edge text-chalk hover:bg-raise-2'}`}
          >
            Today
          </button>
          <button type="button" onClick={setNextMonday} className={`${quickPick} border-edge text-chalk hover:bg-raise-2`}>
            Next Monday
          </button>
        </div>
      </div>

      <div>
        <p className="text-sm font-semibold text-chalk pb-1 border-b border-line">Review</p>
        <dl>
          {[
            ['Name', displayName || 'Not set'],
            ['Goals', fitnessGoals.map((id) => FITNESS_GOALS.find((goal) => goal.id === id)?.label ?? id).join(', ') || 'Not set'],
            ['Days', workoutDays.join(', ') || 'Not set'],
            ['Session', workoutDuration || 'Not set'],
            ['Equipment', `${equipment.length} item${equipment.length === 1 ? '' : 's'}`],
          ].map(([term, value]) => (
            <div key={term} className="flex justify-between gap-4 py-2 border-b border-line text-base">
              <dt className="text-ash">{term}</dt>
              <dd className="text-right text-chalk break-words min-w-0">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
