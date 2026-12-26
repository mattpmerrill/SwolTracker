import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { FOCUS_RING } from '../ui/styles';
import { getPushEnabled, isPushSupported } from '../../lib/push';
import { checkinSettingsView } from '../../utils/checkinView';

/**
 * Settings card for Chad's weekly check-in. Hidden until the server says check-ins are set up.
 * An eligible user gets the switch; someone who cannot use it (a group member, say) gets a plain
 * reason. `checkin` is { status, saving, onSetEnabled, onRefreshStatus } from the shell.
 */
export default function ChadCheckinSettings({ checkin }) {
  const { status, saving = false, onSetEnabled, onRefreshStatus } = checkin || {};
  const [pushEnabled, setPushEnabled] = useState(null);

  // The status may be old (or never fetched, for a user who has not turned this on): ask again
  // whenever the settings open.
  useEffect(() => {
    onRefreshStatus?.();
  }, [onRefreshStatus]);

  useEffect(() => {
    if (!isPushSupported()) return undefined;
    let cancelled = false;
    getPushEnabled()
      .then((enabled) => { if (!cancelled) setPushEnabled(enabled); })
      .catch(() => { if (!cancelled) setPushEnabled(null); });
    return () => { cancelled = true; };
  }, []);

  const view = checkinSettingsView(status, { pushEnabled });
  if (!view.show) return null;

  return (
    <div className="mb-6 border-y border-line py-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 id="weekly-checkin-label" className="text-base font-semibold text-chalk">Weekly check-in with Chad</h3>
          <p id="weekly-checkin-help" className="text-sm text-ash">
            Sunday evening, Chad reviews your week and proposes changes to the next one. You approve every change.
          </p>
        </div>
        {view.canToggle && (
          <button
            type="button"
            role="switch"
            aria-checked={view.enabled}
            aria-labelledby="weekly-checkin-label"
            aria-describedby="weekly-checkin-help"
            disabled={saving}
            onClick={() => onSetEnabled?.(!view.enabled)}
            className={`shrink-0 h-11 w-12 inline-flex items-center disabled:opacity-50 disabled:cursor-not-allowed rounded-control ${FOCUS_RING}`}
          >
            <span className="sr-only">{view.enabled ? 'Turn off weekly check-in' : 'Turn on weekly check-in'}</span>
            <span aria-hidden="true" className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${view.enabled ? 'bg-chalk' : 'border border-edge bg-ground'}`}>
              {saving ? (
                <Loader2 className={`absolute left-1/2 -translate-x-1/2 w-4 h-4 motion-safe:animate-spin ${view.enabled ? 'text-ground' : 'text-chalk'}`} />
              ) : (
                <span className={`inline-block h-5 w-5 rounded-full transition-transform motion-reduce:transition-none ${view.enabled ? 'translate-x-6 bg-ground' : 'translate-x-1 bg-ash'}`} />
              )}
            </span>
          </button>
        )}
      </div>
      {view.explanation && (
        <p className="mt-3 text-sm text-chalk">{view.explanation}</p>
      )}
      {view.pushHint && (
        <p className="mt-3 text-sm text-warn">{view.pushHint}</p>
      )}
    </div>
  );
}
