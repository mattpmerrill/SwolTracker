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

  // Returns the opener it let go of, so a caller that moves on to another dialog can hand it on:
  // that dialog's close then returns focus to the button that started all this.
  const close = useCallback(({ restoreFocus = true } = {}) => {
    setCycleId(null);
    const opener = openerRef.current;
    openerRef.current = null;
    // Some browsers do not focus a button on click, and the opener can be gone by now.
    if (restoreFocus && opener?.isConnected) opener.focus();
    return opener;
  }, []);

  return { cycleId, open, close };
}
