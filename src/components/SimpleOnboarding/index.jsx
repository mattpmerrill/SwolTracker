import { Loader2 } from 'lucide-react';
import Button from '../ui/Button';
import { useSimpleOnboarding } from '../../hooks/useSimpleOnboarding';
import { SCREEN_ORDER } from './validation';
import OnboardingShell from './OnboardingShell';
import BasicsStep from './steps/BasicsStep';
import TrainingStep from './steps/TrainingStep';
import EquipmentStep from './steps/EquipmentStep';
import DatesStep from './steps/DatesStep';

const STEP_COMPONENTS = {
  basics: BasicsStep,
  training: TrainingStep,
  equipment: EquipmentStep,
  dates: DatesStep,
};

export default function SimpleOnboarding({ user, onComplete, onSaveProfile }) {
  const onboarding = useSimpleOnboarding({ user, onComplete, onSaveProfile });
  const { screen, screenIndex, canProceed, handleNext, handleBack, saving, saveError } = onboarding;

  const StepComponent = STEP_COMPONENTS[screen];
  const isLastForm = screen === 'dates';

  return (
    <OnboardingShell
      step={Math.min(screenIndex + 1, SCREEN_ORDER.length)}
      total={SCREEN_ORDER.length}
      footer={(
        <>
          {saveError && <p role="alert" className="mb-3 text-base text-stop">{saveError}</p>}
          <div className="flex gap-3">
            {screenIndex > 0 && (
              <Button onClick={handleBack} disabled={saving}>Back</Button>
            )}
            <Button variant="primary" onClick={handleNext} disabled={!canProceed() || saving} className="flex-1">
              {saving && <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" />}
              {saving ? 'Saving...' : isLastForm ? 'Save and continue' : 'Continue'}
            </Button>
          </div>
        </>
      )}
    >
      {StepComponent && <StepComponent onboarding={onboarding} />}
    </OnboardingShell>
  );
}
