import { useAgentOnboarding } from '../../hooks/useAgentOnboarding';
import OnboardingShell from '../SimpleOnboarding/OnboardingShell';
import WelcomeScreen from './steps/WelcomeScreen';
import ConnectScreen from './steps/ConnectScreen';
import ConfirmScreen from './steps/ConfirmScreen';

const SCREEN_ORDER = ['welcome', 'connect', 'confirm'];

export default function AgentOnboarding({ user, onComplete, onUseFallback, supabase }) {
  const agentOnboarding = useAgentOnboarding({ user, onComplete, supabase });
  const { screen } = agentOnboarding;

  return (
    <OnboardingShell step={SCREEN_ORDER.indexOf(screen) + 1} total={SCREEN_ORDER.length}>
      {screen === 'welcome' && (
        <WelcomeScreen agentOnboarding={agentOnboarding} onUseFallback={onUseFallback} />
      )}
      {screen === 'connect' && <ConnectScreen agentOnboarding={agentOnboarding} />}
      {screen === 'confirm' && <ConfirmScreen agentOnboarding={agentOnboarding} />}
    </OnboardingShell>
  );
}
