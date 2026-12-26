import { WifiOff } from 'lucide-react';

export default function OfflineSyncBanner({ pending, online, blocked }) {
  if (!pending) return null;

  // Retrying cannot help until the user signs in, so say that instead of promising a sync.
  const status = blocked === 'auth'
    ? '. Sign in again to sync.'
    : (online ? '. Syncing…' : '. Will sync when you have signal.');

  return (
    <div role="status" className="mb-3 pb-3 border-b border-line text-sm text-chalk flex items-center gap-2.5">
      <WifiOff aria-hidden="true" className="w-4 h-4 shrink-0 text-warn" />
      <span>
        {pending} {pending === 1 ? 'set' : 'sets'} saved on this phone
        {status}
      </span>
    </div>
  );
}
