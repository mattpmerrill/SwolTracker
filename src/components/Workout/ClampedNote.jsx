import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { FOCUS_RING } from '../ui/styles';

/**
 * A note clamped to a few lines with a Show more / Show less toggle. The
 * toggle appears only when the text really overflows, measured from the DOM,
 * so a short note does not get a pointless button.
 */
export default function ClampedNote({ text, lines = 3, className = 'text-sm text-chalk' }) {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const textRef = useRef(null);
  const textId = useId();

  const measure = useCallback(() => {
    const el = textRef.current;
    if (el) setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, []);

  useLayoutEffect(() => {
    if (expanded) return undefined;
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [expanded, text, measure]);

  return (
    <div>
      <p
        id={textId}
        ref={textRef}
        className={`${className} break-words whitespace-pre-line`}
        style={expanded ? undefined : { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
      >
        {text}
      </p>
      {(overflows || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          aria-controls={textId}
          className={`mt-0.5 text-sm font-semibold text-ash hover:text-chalk underline underline-offset-4 rounded ${FOCUS_RING}`}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}
