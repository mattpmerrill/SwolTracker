import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { signInWithGoogle } from '../lib/supabase';
import ExerciseFigure from './Exercise/ExerciseFigure';
import BarbellMark from './ui/BarbellMark';
import Spinner from './ui/Spinner';
import { FOCUS_RING } from './ui/styles';

/**
 * Login page component with Google OAuth
 */
export default function LoginPage({ isLoading }) {
  const [error, setError] = useState('');

  const handleGoogleLogin = async () => {
    setError('');
    const { error } = await signInWithGoogle();
    if (error) {
      setError(error.message);
    }
  };

  return (
    <main className="relative min-h-dvh bg-ground text-chalk flex flex-col lg:flex-row lg:items-center lg:justify-center lg:gap-10 lg:px-10">
      {/* One page, one ground: brand, the lifter, then the words. The figure takes whatever height is
          left and the stage collapses when there is none to show. A tall lift, so no band stays empty. */}
      <div className="peer empty:hidden relative flex-1 min-h-72 overflow-hidden lg:order-2 lg:flex-none lg:w-[36rem] lg:h-[36rem]">
        <ExerciseFigure name="Overhead Press" className="absolute bottom-0 left-1/2 -translate-x-1/2 h-[calc(100%-4.5rem)] w-auto max-w-none lg:h-full" />
      </div>

      <div className="peer-empty:flex-1 flex flex-col justify-center px-5 pt-5 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] lg:px-0 lg:py-10">
        <div className="w-full max-w-sm mx-auto">
          <h1 className="absolute left-5 top-[calc(1.25rem+env(safe-area-inset-top,0px))] flex items-center gap-3 text-xl font-extrabold tracking-tight lg:static lg:mb-5">
            <BarbellMark className="w-10 h-7" />
            <span className="font-stretch-expanded">SwolTracker</span>
          </h1>
          <p className="type-title text-[32px] leading-[1.1]">Lifting programs from your maxes</p>
          <p className="mt-2 mb-6 text-ash">Every set’s weight is worked out for you.</p>

          {error && (
            <p role="alert" className="mb-3 flex items-start gap-2 text-sm text-stop">
              <AlertCircle aria-hidden="true" className="w-4 h-4 mt-0.5 shrink-0" />
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={isLoading}
            className={`w-full min-h-13 px-6 rounded-control bg-chalk text-ground font-semibold flex items-center justify-center gap-3 hover:opacity-90 transition-opacity disabled:opacity-50 ${FOCUS_RING}`}
          >
            {isLoading ? <Spinner label="Signing in" className="w-5 h-5" /> : (
              <>
                <GoogleMark />
                Continue with Google
              </>
            )}
          </button>
        </div>
      </div>
    </main>
  );
}

/** Google's sign-in "G", in Google's own colours as their branding rules require. */
function GoogleMark() {
  return (
    <svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 48 48">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
