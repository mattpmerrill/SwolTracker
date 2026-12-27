import { useCallback, useRef, useState } from 'react';
import { withoutOverride } from '../../utils/sessionView';

/**
 * The lifter's taps on the accordion. Which card is open is decided by isExerciseOpen; scrolling
 * after a logged set belongs to useRevealNextSet.
 */
export function useExerciseAccordion({ resetKey }) {
  const [state, setState] = useState({ key: resetKey, manual: {} });
  const manual = state.key === resetKey ? state.manual : {};
  const nodes = useRef({});

  const toggle = (index, isOpen) => setState({ key: resetKey, manual: { ...manual, [index]: !isOpen } });

  const finish = useCallback((index) => {
    setState((prev) => ({ ...prev, manual: withoutOverride(prev.manual, index) }));
  }, []);

  const nodeRef = (index) => (node) => { nodes.current[index] = node; };

  return { manual, toggle, finish, nodeRef, nodes };
}
