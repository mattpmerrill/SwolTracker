import { useEffect, useState } from 'react';
import { Share, X } from 'lucide-react';
import { getItem, setItem } from '../utils/storage';
import { shouldShowPwaHint } from '../utils/pwaHint';
import IconButton from './ui/IconButton';

const DISMISS_KEY = 'swoltracker-pwa-hint-dismissed';

function isStandalone() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function isAppleDevice() {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod|macintosh/i.test(navigator.userAgent)
    && 'ontouchend' in document;
}

function platformOf() {
  if (isAppleDevice()) return 'apple';
  if (typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '')) return 'android';
  return 'other';
}

/** Offered after the lifter's first completed workout, never on their first screen. */
export default function PwaInstallHint({ completedWorkoutCount = 0 }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = shouldShowPwaHint({
      standalone: isStandalone(),
      dismissed: Boolean(getItem(DISMISS_KEY)),
      platform: platformOf(),
      completedWorkoutCount,
    });
    if (!show) return;
    const timer = setTimeout(() => setOpen(true), 2500);
    return () => clearTimeout(timer);
  }, [completedWorkoutCount]);

  if (!open) return null;

  const apple = isAppleDevice();

  function dismiss() {
    setItem(DISMISS_KEY, true);
    setOpen(false);
  }

  return (
    <div className="float-above-tabbar fixed left-5 right-5 z-50 mx-auto max-w-md bg-raise-2 border border-line rounded-sheet pl-4 pr-1 py-2 flex items-start gap-2">
      <div className="flex-1 py-1.5 text-sm">
        <p className="font-semibold text-chalk mb-0.5">Add SwolTracker to your Home Screen</p>
        {apple ? (
          <p className="text-ash">
            Tap <Share aria-hidden="true" className="w-3.5 h-3.5 inline mb-0.5" /> Share, then
            <span className="text-chalk"> Add to Home Screen</span>. It opens full screen.
          </p>
        ) : (
          <p className="text-ash">
            In your browser menu, choose <span className="text-chalk">Install app</span> or Add to Home Screen.
          </p>
        )}
      </div>
      <IconButton label="Dismiss" onClick={dismiss}>
        <X aria-hidden="true" className="w-4 h-4" />
      </IconButton>
    </div>
  );
}
