import { useCallback, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { supabase } from './lib/supabase';
import { useSessionContext, ProgramProvider, WorkoutLogProvider } from './contexts';
import { isBootstrapLoadError, shouldShowBootstrapLoading, useAppBootstrap } from './hooks/useAppBootstrap';
import { useOnboardingActions } from './hooks/useOnboardingActions';
import { ROUTES } from './lib/routes';
import { onboardedViaFor, rememberOnboardedVia } from './lib/firstProgram';

import LoginPage from './components/LoginPage';
import BarbellMark from './components/ui/BarbellMark';
import Button from './components/ui/Button';
import Spinner from './components/ui/Spinner';
import OnboardingRouter from './components/OnboardingRouter';
import AuthenticatedShell from './components/AuthenticatedShell';

/**
 * Top-level app gate: auth → onboarding → authenticated shell.
 * Domain state (program / workout log) is provided only once the ready
 * bootstrap bundle exists so consumers always see hydrated data.
 */
export default function SwolTracker() {
  const { authUser, authLoading, signOut } = useSessionContext();
  const { isLoading, bundle, onboarding, reload: reloadApp, loadError } = useAppBootstrap(authUser);
  // How this person just finished onboarding ('agent' or 'manual'), so the first-program screen can
  // lead with the right choice. Tied to the user: someone else signing in on this tab starts clean.
  const [finished, setFinished] = useState(null);
  const finishOnboarding = useCallback((via) => {
    setFinished(rememberOnboardedVia(authUser?.id, via));
    reloadApp();
  }, [authUser, reloadApp]);

  if (shouldShowBootstrapLoading({ authLoading, authUser, isLoading, bundle })) {
    return <LoadingScreen />;
  }

  if (!authUser) {
    return <LoginPage isLoading={authLoading} />;
  }

  if (onboarding) {
    return (
      <OnboardingGate
        onboardingData={onboarding}
        authUser={authUser}
        onComplete={finishOnboarding}
      />
    );
  }

  if (!bundle) {
    if (isBootstrapLoadError(loadError, bundle)) {
      return (
        <main className="min-h-screen bg-ground text-chalk flex items-center justify-center px-5">
          <div className="max-w-sm">
            <BarbellMark className="w-14 h-10 mb-5" />
            <h1 className="type-title text-2xl mb-2">Couldn&apos;t load your training data</h1>
            <p className="text-ash text-pretty mb-6">
              Check your connection and try again. Your sets are not lost.
            </p>
            <Button variant="primary" onClick={reloadApp} className="w-full">
              Try again
            </Button>
          </div>
        </main>
      );
    }
    return <LoadingScreen />;
  }

  return (
    <ProgramProvider bundle={bundle}>
      <WorkoutLogProvider currentUser={authUser.id} bundle={bundle}>
        <Routes>
          <Route
            path="/*"
            element={(
              <AuthenticatedShell
                authUser={authUser}
                signOut={signOut}
                bundle={bundle}
                onboardedVia={onboardedViaFor(finished, authUser.id)}
              />
            )}
          />
        </Routes>
      </WorkoutLogProvider>
    </ProgramProvider>
  );
}

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-ground text-ash flex flex-col items-center justify-center gap-5">
      <BarbellMark className="w-14 h-10" />
      <Spinner label="Loading your training" />
    </div>
  );
}

/**
 * Onboarding is a hard gate: any URL redirects into the flow until complete.
 * After complete, parent reloads the bootstrap bundle and leaves this branch.
 */
function OnboardingGate({ onboardingData, authUser, onComplete }) {
  const [gymId, setGymId] = useState(null);
  const { handleSaveOnboardingProfile } = useOnboardingActions({
    authUser,
    gymId,
    setGymId,
  });

  return (
    <Routes>
      <Route
        path={ROUTES.onboarding}
        element={(
          <OnboardingRouter
            user={onboardingData}
            onComplete={onComplete}
            onSaveProfile={handleSaveOnboardingProfile}
            supabase={supabase}
          />
        )}
      />
      <Route path="*" element={<Navigate to={ROUTES.onboarding} replace />} />
    </Routes>
  );
}
