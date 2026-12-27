import { useEffect, useRef } from 'react';
import { revealScroll } from '../../utils/sessionView';

/**
 * After a tap that starts a rest: bring the next unlogged set above the rest bar (and above the PR
 * banner when that is up). `rest` is the running rest; its id changes once per tap, which is the only
 * thing that may scroll. The set is looked for in the tapped exercise, then in the current one.
 */
export function useRevealNextSet({ rest, currentIndex, nodes, rootRef }) {
  const latest = useRef(currentIndex);
  latest.current = currentIndex;
  const id = rest?.id;
  const tapped = rest?.exerciseIndex;

  useEffect(() => {
    if (id === undefined) return undefined;
    // A frame later the finished card has closed, the next has opened and the bar is docked.
    const frame = window.requestAnimationFrame(() => {
      const openSet = (index) => nodes.current[index]?.querySelector('[data-open-set]');
      const own = openSet(tapped);
      const row = own ?? openSet(latest.current);
      if (!row) return;
      const docked = [...document.querySelectorAll('[data-dock]')].map((node) => node.getBoundingClientRect().top);
      const { top, bottom } = row.getBoundingClientRect();
      const delta = revealScroll({
        top,
        bottom,
        headTop: own ? null : nodes.current[latest.current].getBoundingClientRect().top,
        // The row's scroll margin is the header height, safe area included.
        viewTop: parseFloat(window.getComputedStyle(row).scrollMarginTop) || 0,
        viewBottom: Math.min(window.innerHeight, ...docked),
        editorOpen: Boolean(rootRef.current?.querySelector('[data-set-editor]')),
      });
      if (!delta) return;
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      window.scrollBy({ top: delta, behavior: still ? 'auto' : 'smooth' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [id, tapped, nodes, rootRef]);
}
