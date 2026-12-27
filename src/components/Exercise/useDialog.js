import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** Where Tab goes from `index` among `count` controls, wrapping at both ends. */
export function nextFocus(index, count, backwards) {
  if (!count) return -1;
  if (index < 0) return backwards ? count - 1 : 0;
  return (index + (backwards ? -1 : 1) + count) % count;
}

/** Modal behaviour: focus moves in and back out, Tab stays inside, Escape closes, the page holds still. */
export function useDialog(onClose) {
  const ref = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const before = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...(ref.current?.querySelectorAll(FOCUSABLE) ?? [])];
      const next = nextFocus(controls.indexOf(document.activeElement), controls.length, event.shiftKey);
      event.preventDefault();
      controls[next]?.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  return ref;
}
