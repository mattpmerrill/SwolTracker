import { useCallback, useRef, useState } from 'react';

/**
 * Whether the program builder is open and what opened it: the only part of the builder that lives in
 * the app's first load. Everything else (the engine, the screens) loads when `entry` is first set.
 *
 * `open(startWeek, options)` keeps the old generator's signature, so every entry point reads the same:
 *   options.weekCount  a short request (1 or 2 weeks); omitted for a whole program
 *   options.notes      text for the notes field
 *   options.cycle      the program this one follows
 *   options.review     the review the lifter just read (its lines go to the prompt)
 *   options.opener     the element to give focus back to; defaults to what has focus now
 */
export function useProgramBuilderLauncher() {
  const [entry, setEntry] = useState(null);
  const openerRef = useRef(null);

  const open = useCallback((startWeek, options = {}) => {
    const { opener = null, ...rest } = options;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    openerRef.current = opener || (active && active !== document.body ? active : null);
    setEntry({ startWeek, ...rest });
  }, []);

  const close = useCallback(() => {
    setEntry(null);
    const opener = openerRef.current;
    openerRef.current = null;
    // The opener can be gone by now (a program that was saved replaces the button that asked for it).
    if (opener?.isConnected) opener.focus();
  }, []);

  return { entry, open, close };
}
