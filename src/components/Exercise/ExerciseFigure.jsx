import { useState } from 'react';
import { findMotion, stillUrl } from '../../lib/exerciseMotion';

/**
 * The figure doing an exercise, worked muscles lit. Renders `fallback` (nothing by default) when the library
 * has no matching movement or the picture cannot be loaded, so callers lay out for both cases.
 *   name       exercise name as it appears in the program
 *   body       'male' | 'female'
 *   className  size and placement; the image is square and contained
 *   onMissing  called when the picture cannot be loaded
 */
export default function ExerciseFigure({ name, body = 'male', className = '', onMissing, fallback = null }) {
  const motion = findMotion(name);
  const src = motion && stillUrl(motion.id, body);
  const [failed, setFailed] = useState(null);
  if (!src || failed === src) return fallback;
  return (
    <img
      src={src}
      alt=""
      width={500}
      height={500}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => {
        setFailed(src);
        onMissing?.();
      }}
      className={`aspect-square object-contain select-none ${className}`}
    />
  );
}
