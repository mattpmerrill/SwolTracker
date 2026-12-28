import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { motionKey } from '../../../lib/exerciseMotion';
import { figureCaption, libraryName } from '../shownAs';

it('labels the card when the figure is another version of the exercise', () => {
  expect(figureCaption('Reverse Lunges')).toBe('Shown: Bodyweight Reverse Lunge');
  expect(figureCaption('Calf Raises')).toBe('Shown: Standing Calf Raise Machine');
  expect(figureCaption('Skull Crushers')).toBe('Shown: EZ Bar Skullcrusher');
});

it('does not promise a pull for the sled, whose figure only pushes', () => {
  expect(figureCaption('Sled Push')).toBeNull();
  expect(figureCaption('Weight Sled Push')).toBe('Shown: Sled Push');
});

it('says nothing when the names agree, or there is no figure', () => {
  expect(figureCaption('Barbell Bench Press')).toBeNull();
  expect(figureCaption('BB Bench Press (heavy)')).toBeNull();
  expect(figureCaption('Something nobody does')).toBeNull();
});

// The sheet takes its names from the manifest. The card must say the same words.
it('names every movement with the manifest\'s words', () => {
  const { exercises } = JSON.parse(readFileSync('public/motion/manifest.json', 'utf8'));
  const different = Object.entries(exercises).filter(([id, entry]) => motionKey(libraryName(id)) !== motionKey(entry.name));
  expect(different).toEqual([]);
});
