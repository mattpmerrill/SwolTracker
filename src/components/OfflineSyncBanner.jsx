import { WifiOff } from 'lucide-react';

export default function OfflineSyncBanner({ pending, setsOnly, online, blocked, unsaved, busy }) {
  if (!pending) return null;

  // Retrying cannot help until the user signs in, so say that instead of promising a sync.
  let status = '. Syncing…';
  if (blocked === 'auth') status = '. Sign in again to sync.';
  else if (unsaved) status = '. Keep this page open.';
  else if (!online) status = '. Will sync when you have signal.';
  else if (busy) status = ', not sent yet. Close your other SwolTracker tab if this stays.';
  // Finishes, edits and skips are not sets. And when the browser refuses to store, nothing may be
  // called saved.
  const count = unsaved || pending;
  const noun = setsOnly && !unsaved ? 'set' : 'change';
  const what = `${noun}${count === 1 ? '' : 's'} ${unsaved ? 'not saved yet' : 'saved on this phone'}`;

  return (
    <div role="status" className="mb-3 pb-3 border-b border-line text-sm text-chalk flex items-center gap-2.5">
      <WifiOff aria-hidden="true" className="w-4 h-4 shrink-0 text-warn" />
      <span>
        {count} {what}
        {status}
      </span>
    </div>
  );
}
