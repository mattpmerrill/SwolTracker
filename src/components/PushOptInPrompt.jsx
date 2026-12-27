import { useState } from 'react';
import { subscribeToPush } from '../lib/push';
import Button from './ui/Button';
import Spinner from './ui/Spinner';

const FLAG = 'swoltracker-push-prompt-shown';

export default function PushOptInPrompt({ onClose }) {
  const [busy, setBusy] = useState(false);

  const enable = async () => {
    setBusy(true);
    await subscribeToPush();
    localStorage.setItem(FLAG, '1');
    onClose();
  };

  const dismiss = () => {
    localStorage.setItem(FLAG, '1');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-ground/80 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="push-prompt-title" className="w-full max-w-sm bg-raise border border-line rounded-sheet p-5">
        <h2 id="push-prompt-title" className="text-xl font-semibold mb-1">Workout reminders</h2>
        <p className="text-sm text-ash mb-5">
          Get a reminder when your next workout is due.
        </p>
        <div className="flex gap-2">
          <Button variant="primary" onClick={enable} disabled={busy} className="flex-1">
            {busy ? <Spinner label="Turning on reminders" className="w-5 h-5" /> : 'Turn on reminders'}
          </Button>
          <Button variant="quiet" onClick={dismiss}>Not now</Button>
        </div>
      </div>
    </div>
  );
}
