import { useState } from 'react';
import AgentOnboarding from './AgentOnboarding';
import SimpleOnboarding from './SimpleOnboarding';

/**
 * Product onboarding entry — agent-native first, Simple as manual fallback.
 *
 * Primary: AgentOnboarding — MCP agent interviews + writes profile/program.
 * Fallback: SimpleOnboarding — grouped form path ("No agent? Set up manually"). It saves the profile and
 * equipment; the First Program screen then opens the program builder.
 * Both paths call `onComplete('agent' | 'manual')` so the app knows how the person finished.
 *
 * Legacy 13-step wizard hard-deleted 2026-07-14 (Phase 1.3 completion).
 */
export default function OnboardingRouter({
  user,
  onComplete,
  onSaveProfile,
  supabase,
}) {
  const [path, setPath] = useState('agent'); // 'agent' | 'simple'

  if (path === 'simple') {
    return (
      <SimpleOnboarding
        user={user}
        onComplete={() => onComplete('manual')}
        onSaveProfile={onSaveProfile}
      />
    );
  }

  return (
    <AgentOnboarding
      user={user}
      onComplete={() => onComplete('agent')}
      onUseFallback={() => setPath('simple')}
      supabase={supabase}
    />
  );
}
