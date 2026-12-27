import { useState, useEffect } from 'react';
import {
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
  testPush,
  getPushEnabled,
} from '../lib/push';
import Button from './ui/Button';
import Spinner from './ui/Spinner';

export default function PushSettings() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const supported = isPushSupported();

  useEffect(() => {
    if (supported) getPushEnabled().then(setEnabled);
  }, [supported]);

  const toggle = async () => {
    setBusy(true);
    setDenied(false);
    const res = enabled ? await unsubscribeFromPush() : await subscribeToPush();
    setBusy(false);
    if (res.ok) setEnabled(!enabled);
    else if (res.error === 'denied') setDenied(true);
  };

  const sendTest = async () => {
    setBusy(true);
    await testPush();
    setBusy(false);
  };

  if (!supported) return null;

  return (
    <section className="py-5">
      <h3 className="text-lg font-semibold">Workout reminders</h3>
      <p className="text-sm text-ash mb-3">A notification when a workout is due.</p>
      {denied && (
        <p className="text-sm text-warn mb-3">
          Notifications are blocked. Allow them in your browser settings, then try again.
        </p>
      )}
      <div className="flex gap-2">
        <Button onClick={toggle} disabled={busy} className="flex-1">
          {busy ? <Spinner label="Saving" className="w-5 h-5" /> : enabled ? 'Turn off reminders' : 'Turn on reminders'}
        </Button>
        {enabled && (
          <Button variant="quiet" onClick={sendTest} disabled={busy}>Send test</Button>
        )}
      </div>
    </section>
  );
}
