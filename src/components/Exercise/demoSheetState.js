// The decisions of the form sheet: what each state says, the choices, and the labels.
import { motionKey } from '../../lib/exerciseMotion';
import { REVIEWED_MISTAKES } from './reviewedMistakes';

export const SPEEDS = { full: 1, half: 0.5 };

export const toggleSpeed = (speed) => (speed === SPEEDS.full ? SPEEDS.half : SPEEDS.full);

/**
 * A program's "Reverse Lunges" or "Skull Crushers" does not say which version it means, and the figure
 * has to pick one. When the library's name differs from the program's, say which one is on screen.
 */
export function shownAs(name, libraryName) {
  if (!libraryName) return null;
  const bare = String(name ?? '').replace(/\([^()]*\)/g, ' ');
  return motionKey(bare) === motionKey(libraryName) ? null : `Shown: ${libraryName}`;
}

/** What the sheet starts as. A browser that cannot unpack the clips will not on a retry either. */
export function initialStatus(id, scope) {
  if (!id) return 'missing';
  return 'DecompressionStream' in scope ? 'loading' : 'unsupported';
}

/** With reduced motion the figure waits to be played. */
export const startsPlaying = (reducedMotion) => !reducedMotion;

/** The mistakes to offer for a movement: only those someone has watched (see reviewedMistakes.js). */
export const offeredMistakes = (id, mistakes = []) => (REVIEWED_MISTAKES.has(id) ? mistakes : []);

export const formChoices = (mistakes = []) => [
  { id: null, label: 'Good form' },
  ...mistakes.map(({ id, label }) => ({ id, label })),
];

const PLACES = {
  elbows: 'elbows',
  knees: 'knees',
  feet: 'feet',
  back: 'back',
  hips: 'hips',
  neck: 'neck',
  head: 'head',
  shoulders: 'shoulders',
  wrists: 'wrists',
  hands: 'hands',
  chest: 'chest',
};

/** One line saying what is on screen and where to look. */
export function formCue(mistake) {
  if (!mistake) return 'Lit up: the muscles doing the work. Drag the figure to turn it.';
  const place = PLACES[mistake.region];
  return place
    ? `This is the mistake. Watch the ${place}, marked on the figure.`
    : 'This is the mistake. Watch the marked spot on the figure.';
}

/**
 * Bars for the worked muscles, strongest first as the library lists them. A few movements list a
 * muscle twice; it gets one bar, for the group with the larger share. `number` is the group's place in
 * the clip, which is what the figure lights.
 */
export const muscleRows = (muscles = []) => {
  const rows = new Map();
  muscles.forEach(([name, share], index) => {
    if (rows.has(name) && rows.get(name).share >= share) return;
    rows.set(name, { number: index + 1, share });
  });
  return [...rows].map(([name, { number, share }]) => ({
    number,
    name,
    width: Math.round(Math.max(0.1, Math.min(1, share)) * 100),
    main: share >= 0.8,
  }));
};

export const toggleMuscle = (selected, number) => (selected === number ? 0 : number);

/** What covers the live figure in each state; null when the figure itself shows. */
export function stageMessage(status) {
  if (status === 'unsupported') return { text: 'This device cannot draw the 3D figure.', retry: false };
  if (status === 'failed') return { text: 'The 3D figure did not load. Check your connection.', retry: true };
  if (status === 'missing') return { text: 'There is no form demo for this exercise yet.', retry: false };
  return null;
}
