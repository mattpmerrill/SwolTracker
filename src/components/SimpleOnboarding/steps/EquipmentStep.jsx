import { EQUIPMENT } from '../../../constants/onboardingOptions';
import { OptionRow, StepHeading } from '../OnboardingShell';

export default function EquipmentStep({ onboarding }) {
  const {
    workoutLocation, setWorkoutLocation,
    equipment, toggleEquipment,
  } = onboarding;

  return (
    <div className="space-y-8">
      <StepHeading title="Where and what">Where you train and what you have there.</StepHeading>

      <div role="group" aria-label="Location">
        <p className="text-sm font-semibold text-chalk pb-1 border-b border-line">Location</p>
        <OptionRow label="Home" hint="Home gym" selected={workoutLocation === 'home'} onClick={() => setWorkoutLocation('home')} />
        <OptionRow label="Gym" hint="Commercial" selected={workoutLocation === 'gym'} onClick={() => setWorkoutLocation('gym')} />
      </div>

      <div role="group" aria-label="Equipment">
        <p className="text-sm font-semibold text-chalk pb-1 border-b border-line">Equipment ({equipment.length})</p>
        <div className="grid grid-cols-2 gap-x-4">
          {EQUIPMENT.map((eq) => (
            <OptionRow key={eq.id} multiple label={eq.label} selected={equipment.includes(eq.id)} onClick={() => toggleEquipment(eq.id)} />
          ))}
        </div>
      </div>
    </div>
  );
}
