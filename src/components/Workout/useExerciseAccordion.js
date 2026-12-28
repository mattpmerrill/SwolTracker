import { useCallback, useEffect, useRef, useState } from 'react';
import { headerToFocus, isStrayFinishTap, isStrayLogTap, withoutOverride } from '../../utils/sessionView';

/** The newest value behind a stable ref, for a handler that must not run on the render it was made in. */
export function useLatest(value) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/**
 * The lifter's taps on the accordion and on its sets. Which card is open is decided by isExerciseOpen;
 * scrolling after a logged set belongs to useRevealNextSet.
 */
export function useExerciseAccordion({ resetKey, currentIndex = null }) {
  const [state, setState] = useState({ key: resetKey, manual: {} });
  const manual = state.key === resetKey ? state.manual : {};
  const nodes = useRef({});
  const lastLogTap = useRef(null);
  const focusRequest = useRef(null);

  // A card's header is a different button open and closed, so a keyboard user's focus has to be put
  // back. A click with detail 0 is the keyboard's; a touch or mouse user's focus is left alone.
  const toggle = (index, isOpen, event) => {
    if (event?.detail === 0) focusRequest.current = { index };
    setState({ key: resetKey, manual: { ...manual, [index]: !isOpen } });
  };

  /** Whether this press on a set may log it. One instance for all cards: the stray tap lands on another. */
  const admitLogTap = useCallback((tap) => {
    if (isStrayLogTap(lastLogTap.current, tap)) return false;
    lastLogTap.current = tap;
    if (tap.keyboard && tap.closesCard) focusRequest.current = { index: tap.index, finished: true };
    return true;
  }, []);

  /** Whether this press on "Finish workout", or on a control below it, was meant for it. */
  const admitFinishTap = useCallback((tap) => !isStrayFinishTap(lastLogTap.current, tap), []);

  // After whichever render the request caused: by then the new header exists.
  useEffect(() => {
    const request = focusRequest.current;
    if (!request) return;
    focusRequest.current = null;
    nodes.current[headerToFocus(request, currentIndex)]?.querySelector('[data-exercise-header]')?.focus();
  });

  const finish = useCallback((index) => {
    setState((prev) => ({ ...prev, manual: withoutOverride(prev.manual, index) }));
  }, []);

  const nodeRef = (index) => (node) => { nodes.current[index] = node; };

  return { manual, toggle, finish, admitLogTap, admitFinishTap, nodeRef, nodes };
}
