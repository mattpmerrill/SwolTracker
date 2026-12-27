import { lazyWithBoundary } from '../lazyWithBoundary';

// The builder, its screens and the generation engine are one chunk fetched the first time it opens.
// Nothing here imports them statically: the app's first load pays for none of it.
const ProgramBuilder = lazyWithBoundary(() => import('./ProgramBuilder'), 'Program builder');

/**
 * Mounts the next-program builder while `entry` is set. `entry` says what opened it (the first week
 * to plan, a short request, the program it follows, the review the lifter just read).
 */
export default function ProgramBuilderHost({ entry, ...props }) {
  if (!entry) return null;
  return <ProgramBuilder entry={entry} {...props} />;
}
