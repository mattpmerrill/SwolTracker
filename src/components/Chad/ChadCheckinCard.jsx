import { useEffect, useRef, useState } from 'react';
import { Check, X, Loader2, ChevronDown, MessageCircle, AlertTriangle } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { FOCUS_RING } from '../ui/styles';
import DayDiff from './DayDiff';
import {
  applyButtonLabel,
  defaultSelectedIds,
  pruneSelected,
  toggleSelected,
} from '../../utils/checkinView';

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function Spinner() {
  return <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />;
}

function BulletList({ title, items }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="text-sm font-semibold text-chalk mb-1">{title}</p>
      <ul className="list-disc pl-5 space-y-1 marker:text-ash">
        {items.map((item, i) => (
          <li key={`${item}-${i}`} className="text-base text-chalk leading-snug break-words">{item}</li>
        ))}
      </ul>
    </div>
  );
}

function ChangeRow({ change, checked, expanded, disabled, onToggle, onExpand }) {
  const detailsId = `checkin-change-${change.id}`;
  return (
    <li className="border-b border-line py-3">
      <div className="flex items-start gap-3">
        <input
          id={`${detailsId}-box`}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          className={`mt-0.5 h-5 w-5 shrink-0 accent-chalk ${FOCUS_RING}`}
        />
        <div className="min-w-0 flex-1">
          <label htmlFor={`${detailsId}-box`} className="block cursor-pointer">
            <span className="block text-sm font-semibold text-ash">{change.day}</span>
            <span className="block text-base text-chalk leading-snug break-words">{change.summary}</span>
          </label>
          {change.reason && <p className="text-sm text-ash mt-1 leading-snug break-words">{change.reason}</p>}
          <button
            type="button"
            onClick={onExpand}
            aria-expanded={expanded}
            aria-controls={detailsId}
            className={`min-h-11 inline-flex items-center gap-1 text-sm font-semibold text-chalk rounded-control ${FOCUS_RING}`}
          >
            {expanded ? 'Hide' : 'Show'} before and after
            <ChevronDown aria-hidden="true" className={`w-4 h-4 transition-transform motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
      {expanded && (
        <div id={detailsId} className="mt-2 pl-8">
          <DayDiff before={change.before} after={change.after} />
        </div>
      )}
    </li>
  );
}

/**
 * Chad's weekly check-in: a recap of the week that ended and up to four proposed changes to the next
 * one. Nothing is saved until the user applies. Lives above the "Ask Chad" entry on the workout
 * screen. `view` comes from buildCheckinView (utils/checkinView.js); the actions come from useCheckin.
 */
export default function ChadCheckinCard({ view, busy, error, focused, onDecide, onTalk, onDismiss, onFocusHandled }) {
  const rootRef = useRef(null);
  const [expanded, setExpanded] = useState({});
  // The ticks belong to one check-in. A different id (or a refreshed set of changes) starts over
  // from "all ticked" rather than carrying stale ids into acceptIds.
  const [selection, setSelection] = useState({ id: view.id, ids: defaultSelectedIds(view.changes) });
  const selectedIds = selection.id === view.id ? pruneSelected(selection.ids, view.changes) : defaultSelectedIds(view.changes);

  // A push deep link asked for this card: bring it into view and move keyboard focus to it.
  useEffect(() => {
    if (!focused || !rootRef.current) return;
    rootRef.current.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    rootRef.current.focus?.({ preventScroll: true });
    onFocusHandled?.();
  }, [focused, onFocusHandled]);

  const working = busy === 'checkin';
  const [activeAction, setActiveAction] = useState(null);
  const run = async (action, ids) => {
    setActiveAction(action);
    await onDecide(ids);
    setActiveAction(null);
  };

  const toggle = (changeId) => setSelection({
    id: view.id,
    ids: toggleSelected(selectedIds, changeId, view.changes),
  });

  const cardError = error && error.id === view.id ? error.message : null;

  return (
    <section
      ref={rootRef}
      id={`checkin-${view.id}`}
      tabIndex={-1}
      aria-label={`Chad's Week ${view.reviewWeek} check-in`}
      className={`scroll-mt-20 border-y border-line py-4 ${FOCUS_RING}`}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ash">Chad, week {view.reviewWeek} check-in</p>
          <h3 className="mt-0.5 text-xl font-semibold text-chalk leading-snug break-words">{view.headline}</h3>
          {view.open && view.expiryLabel && <p className="mt-1 text-sm text-ash">{view.expiryLabel}</p>}
        </div>
        {!view.open && (
          <IconButton label="Dismiss check-in" onClick={onDismiss} className="-mr-2">
            <X aria-hidden="true" className="w-4 h-4" />
          </IconButton>
        )}
      </div>

      <BulletList title="Wins" items={view.wins} />
      <BulletList title="Keep an eye on" items={view.watch} />

      {view.open && view.changes.length > 0 && (
        <div className="mt-5">
          <p className="pb-2 border-b border-line text-sm font-semibold text-chalk">
            Proposed for week {view.targetWeek}
          </p>
          <ul>
            {view.changes.map((change) => (
              <ChangeRow
                key={change.id}
                change={change}
                checked={selectedIds.includes(change.id)}
                expanded={expanded[change.id] === true}
                disabled={working}
                onToggle={() => toggle(change.id)}
                onExpand={() => setExpanded((prev) => ({ ...prev, [change.id]: !prev[change.id] }))}
              />
            ))}
          </ul>
        </div>
      )}

      {cardError && (
        <p role="alert" className="mt-3 flex items-start gap-2 text-sm text-warn">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{cardError}</span>
        </p>
      )}

      {view.open ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {view.ackOnly ? (
            <Button variant="primary" onClick={() => run('ack', [])} disabled={working}>
              {working && activeAction === 'ack' ? <Spinner /> : <Check aria-hidden="true" className="w-4 h-4" />}
              Got it
            </Button>
          ) : (
            <Button variant="primary" onClick={() => run('apply', selectedIds)} disabled={working || selectedIds.length === 0}>
              {working && activeAction === 'apply' ? <Spinner /> : <Check aria-hidden="true" className="w-4 h-4" />}
              {applyButtonLabel(selectedIds.length)}
            </Button>
          )}
          <Button onClick={onTalk} disabled={working}>
            <MessageCircle aria-hidden="true" className="w-4 h-4" />
            Talk to Chad about it
          </Button>
          {!view.ackOnly && (
            <Button variant="quiet" onClick={() => run('skip', [])} disabled={working}>
              {working && activeAction === 'skip' ? <Spinner /> : null}
              Skip this week
            </Button>
          )}
        </div>
      ) : (
        <p role="status" className="mt-4 flex items-start gap-2 text-base text-chalk">
          {view.status === 'failed' || view.status === 'expired'
            ? <AlertTriangle className="w-4 h-4 mt-1 shrink-0 text-warn" aria-hidden="true" />
            : <Check className="w-4 h-4 mt-1 shrink-0 text-chalk" aria-hidden="true" />}
          <span>{view.resultSummary}</span>
        </p>
      )}
    </section>
  );
}
