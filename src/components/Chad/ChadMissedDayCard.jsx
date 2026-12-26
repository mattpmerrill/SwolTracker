import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, AlertTriangle } from 'lucide-react';
import Button from '../ui/Button';
import { FOCUS_RING } from '../ui/styles';

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/**
 * Chad noticed a planned workout went unlogged and offers to move it to a rest day later in the
 * week. Nothing moves until the user taps. `view` comes from buildOfferView (utils/checkinView.js).
 */
export default function ChadMissedDayCard({ view, busy, error, focused, onAnswer, onFocusHandled }) {
  const rootRef = useRef(null);
  const [activeAction, setActiveAction] = useState(null);

  useEffect(() => {
    if (!focused || !rootRef.current) return;
    rootRef.current.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    rootRef.current.focus?.({ preventScroll: true });
    onFocusHandled?.();
  }, [focused, onFocusHandled]);

  const working = busy === 'offer';
  const run = async (action, accept) => {
    setActiveAction(action);
    await onAnswer(accept);
    setActiveAction(null);
  };
  const cardError = error && error.id === view.id ? error.message : null;

  return (
    <section
      ref={rootRef}
      id={`offer-${view.id}`}
      tabIndex={-1}
      aria-label={view.title}
      className={`scroll-mt-20 border-y border-line py-4 ${FOCUS_RING}`}
    >
      <h3 className="text-xl font-semibold text-chalk leading-snug">{view.title}</h3>
      <p className="text-base text-ash mt-1">
        Want me to move it to {view.toDay} so you don't lose the week's work?
      </p>

      {cardError && (
        <p role="alert" className="mt-3 flex items-start gap-2 text-sm text-warn">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{cardError}</span>
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => run('accept', true)} disabled={working}>
          {working && activeAction === 'accept'
            ? <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
            : <Check aria-hidden="true" className="w-4 h-4" />}
          {view.acceptLabel}
        </Button>
        <Button onClick={() => run('decline', false)} disabled={working}>
          {working && activeAction === 'decline' ? <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" /> : null}
          {view.declineLabel}
        </Button>
      </div>
    </section>
  );
}
