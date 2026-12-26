import { useCallback, useEffect, useRef, useState } from 'react';
import { needsScroll, withoutOverride } from '../../utils/sessionView';

/**
 * The lifter's taps on the accordion, and the one scroll it makes: to the next exercise, only right
 * after the current one is finished and only if it is out of sight. Which card is open is decided by
 * isExerciseOpen.
 */
export function useExerciseAccordion({ resetKey, currentIndex }) {
  const [state, setState] = useState({ key: resetKey, manual: {} });
  const manual = state.key === resetKey ? state.manual : {};
  const nodes = useRef({});
  const finished = useRef(null);

  const toggle = (index, isOpen) => setState({ key: resetKey, manual: { ...manual, [index]: !isOpen } });

  const finish = useCallback((index) => {
    if (index === currentIndex) finished.current = index;
    setState((prev) => ({ ...prev, manual: withoutOverride(prev.manual, index) }));
  }, [currentIndex]);

  useEffect(() => {
    if (finished.current === null || finished.current === currentIndex) return;
    finished.current = null;
    const node = nodes.current[currentIndex];
    if (!node || !needsScroll(node.getBoundingClientRect().top, window.innerHeight)) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
  }, [currentIndex]);

  const nodeRef = (index) => (node) => { nodes.current[index] = node; };

  return { manual, toggle, finish, nodeRef };
}
