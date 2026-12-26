import { useId } from 'react';
import { Minus, Plus } from 'lucide-react';
import IconButton from '../../ui/IconButton';
import { FIELD } from '../../ui/styles';
import { OptionRow, StepHeading } from '../OnboardingShell';

const GENDERS = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'other', label: 'Other' },
];

function Stepper({ label, value, unit, onLess, onMore }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-3 py-2 border-b border-line">
      <span className="flex-1 text-base text-chalk">{label}</span>
      <IconButton label={`Lower ${label.toLowerCase()}`} onClick={onLess} className="border border-edge">
        <Minus aria-hidden="true" className="w-5 h-5" />
      </IconButton>
      <span className="min-w-24 text-center">
        <span className="text-2xl font-semibold text-chalk type-figure">{value}</span>
        <span className="ml-1 text-sm text-ash">{unit}</span>
      </span>
      <IconButton label={`Raise ${label.toLowerCase()}`} onClick={onMore} className="border border-edge">
        <Plus aria-hidden="true" className="w-5 h-5" />
      </IconButton>
    </div>
  );
}

export default function BasicsStep({ onboarding }) {
  const { displayName, setDisplayName, gender, setGender, age, setAge, weight, setWeight } = onboarding;
  const nameId = useId();

  return (
    <div className="space-y-8">
      <StepHeading title="The basics">Name, gender, age and weight.</StepHeading>

      <div>
        <label htmlFor={nameId} className="block text-sm font-semibold text-chalk mb-2">Name</label>
        <input
          id={nameId}
          type="text"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Your name"
          className={FIELD}
        />
      </div>

      <div role="group" aria-label="Gender">
        <p className="text-sm font-semibold text-chalk pb-1 border-b border-line">Gender</p>
        {GENDERS.map((g) => (
          <OptionRow key={g.id} label={g.label} selected={gender === g.id} onClick={() => setGender(g.id)} />
        ))}
      </div>

      <div className="border-t border-line">
        <Stepper
          label="Age"
          value={age}
          unit="years"
          onLess={() => setAge(Math.max(13, age - 1))}
          onMore={() => setAge(Math.min(99, age + 1))}
        />
        <Stepper
          label="Weight"
          value={weight}
          unit="lb"
          onLess={() => setWeight(Math.max(50, weight - 5))}
          onMore={() => setWeight(Math.min(500, weight + 5))}
        />
      </div>
    </div>
  );
}
