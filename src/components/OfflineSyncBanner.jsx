import { WifiOff } from 'lucide-react';

export default function OfflineSyncBanner({ pending, online, blocked, unsaved }) {
  if (!pending) return null;

  // Retrying cannot help until the user signs in, so say that instead of promising a sync.
  const status = blocked === 'auth'
    ? '. Sign in again to sync.'
    : unsaved ? '. Keep this page open.' : (online ? '. Syncing…' : '. Will sync when you have signal.');
  // When the browser refuses to store, nothing may be called saved.
  const what = unsaved
    ? `${pending === 1 ? 'change' : 'changes'} not saved yet`
    : `${pending === 1 ? 'set' : 'sets'} saved on this phone`;

  return (
    <div role="status" className="mb-3 pb-3 border-b border-line text-sm text-chalk flex items-center gap-2.5">
      <WifiOff aria-hidden="true" className="w-4 h-4 shrink-0 text-warn" />
      <span>
        {pending} {what}
        {status}
      </span>
    </div>
  );
}
