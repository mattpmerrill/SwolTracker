// Which version of a movement the figure shows, said when it is not the program's own name for it.
import { findMotion, motionKey } from '../../lib/exerciseMotion';
import { MOTION_NAMES } from '../../lib/exerciseMotionIndex.js';

/**
 * A program's "Reverse Lunges" or "Skull Crushers" does not say which version it means, and the figure
 * has to pick one. When the library's name differs from the program's, say which one is on screen.
 */
export function shownAs(name, libraryName) {
  if (!libraryName) return null;
  const bare = String(name ?? '').replace(/\([^()]*\)/g, ' ');
  return motionKey(bare) === motionKey(libraryName) ? null : `Shown: ${libraryName}`;
}

const SPELLED = { ez: 'EZ', on: 'on', to: 'to', with: 'with' };

/**
 * A movement's name from its id. The card cannot wait for the manifest (the sheet's source of names):
 * it has to say this with no signal too. The words are the same; only hyphens and brackets differ.
 */
export const libraryName = (id) =>
  MOTION_NAMES[id] ?? id.split('-').map((word) => SPELLED[word] ?? word[0].toUpperCase() + word.slice(1)).join(' ');

/** The label under an exercise's figure, or null when it needs none. */
export function figureCaption(name) {
  const id = findMotion(name)?.id;
  return id ? shownAs(name, libraryName(id)) : null;
}
