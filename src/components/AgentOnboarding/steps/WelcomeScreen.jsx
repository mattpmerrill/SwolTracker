import { Loader2 } from 'lucide-react';
import Button from '../../ui/Button';

export default function WelcomeScreen({ agentOnboarding, onUseFallback }) {
  const { busy, error, handleConnect } = agentOnboarding;

  return (
    <div>
      <h1 className="type-title text-3xl text-chalk">Your agent runs the setup</h1>
      <p className="mt-3 text-base text-ash max-w-[50ch]">
        Connect your AI assistant and it will interview you, build your profile, and save your first 4-week program.
      </p>

      <div className="mt-8 space-y-3">
        <Button variant="primary" onClick={handleConnect} disabled={busy} className="w-full">
          {busy && <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" />}
          {busy ? 'Setting up your agent key...' : 'Connect my agent'}
        </Button>
        {onUseFallback && (
          <Button variant="quiet" onClick={onUseFallback} disabled={busy} className="w-full">
            No agent? Set up manually
          </Button>
        )}
      </div>

      {error && <p role="alert" className="mt-4 text-base text-stop">{error}</p>}
    </div>
  );
}
