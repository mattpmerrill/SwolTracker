import { useCallback, useRef, useState } from 'react';

/**
 * Which program's review is open, and where focus goes when it closes. Several buttons open the
 * same sheet (the wrap-up card, the "Program complete" state, the overview), so the one that was
 * used is handed in: focus returns to it, or stays where the next dialog put it when the lifter
 * moved on to planning.
 */
export function useProgramReviewLauncher() {
  const [cycleId, setCycleId] = useState(null);
  const openerRef = useRef(null);

  const open = useCallback((cycle, opener = null) => {
    openerRef.current = opener;
    setCycleId(cycle.id);
  }, []);

  const close = useCallback(({ restoreFocus = true } = {}) => {
    setCycleId(null);
    const opener = openerRef.current;
    openerRef.current = null;
    // Some browsers do not focus a button on click, and the opener can be gone by now.
    if (restoreFocus && opener?.isConnected) opener.focus();
  }, []);

  return { cycleId, open, close };
}
