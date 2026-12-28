import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REVIEWED_MISTAKES } from '../reviewedMistakes';
import {
  SPEEDS,
  initialStatus,
  formChoices,
  formCue,
  muscleRows,
  offeredMistakes,
  stageMessage,
  startsPlaying,
  toggleMuscle,
  toggleSpeed,
} from '../demoSheetState';
import { shownAs } from '../shownAs';
import { nextFocus } from '../useDialog';

describe('form sheet decisions', () => {
  it('switches between full and half speed', () => {
    expect(toggleSpeed(SPEEDS.full)).toBe(SPEEDS.half);
    expect(toggleSpeed(SPEEDS.half)).toBe(SPEEDS.full);
  });

  it('starts paused when motion is reduced', () => {
    expect(startsPlaying(true)).toBe(false);
    expect(startsPlaying(false)).toBe(true);
  });

  it('offers good form first, then each mistake by its own words', () => {
    const choices = formChoices([{ id: 'knees', label: 'Knees cave in', region: 'knees' }]);
    expect(choices).toEqual([
      { id: null, label: 'Good form' },
      { id: 'knees', label: 'Knees cave in' },
    ]);
  });

  it('offers mistakes only for movements whose mistake views were watched', () => {
    const mistakes = [{ id: 'knees', label: 'Knees cave in', region: 'knees' }];
    expect(offeredMistakes('barbell-squat', mistakes)).toEqual(mistakes);
    expect(offeredMistakes('pause-squat', mistakes)).toEqual([]);
    const { exercises } = JSON.parse(readFileSync(new URL('../../../../public/motion/manifest.json', import.meta.url), 'utf8'));
    expect([...REVIEWED_MISTAKES].filter((id) => !exercises[id]?.mistakes.length)).toEqual([]);
  });

  it('says where to look, even for a region it has no word for', () => {
    expect(formCue({ region: 'knees' })).toContain('knees');
    expect(formCue({ region: 'somewhere' })).toContain('marked spot');
    expect(formCue(null)).toContain('muscles');
  });

  it('turns shares into bars and tells main muscles from helpers', () => {
    expect(muscleRows([['Quads', 1], ['Hamstrings', 0.35]])).toEqual([
      { number: 1, name: 'Quads', width: 100, main: true },
      { number: 2, name: 'Hamstrings', width: 35, main: false },
    ]);
    expect(toggleMuscle(0, 2)).toBe(2);
    expect(toggleMuscle(2, 2)).toBe(0);
  });

  it('gives a muscle the library lists twice one bar, lighting the stronger group', () => {
    expect(muscleRows([['Core', 1], ['Hip Flexors', 0.4], ['Hip Flexors', 0.7]])).toEqual([
      { number: 1, name: 'Core', width: 100, main: true },
      { number: 3, name: 'Hip Flexors', width: 70, main: false },
    ]);
  });

  it('names the version on screen when the program only gave a generic name', () => {
    expect(shownAs('Skull Crushers', 'EZ Bar Skullcrusher')).toBe('Shown: EZ Bar Skullcrusher');
    expect(shownAs('Reverse Lunges', 'Bodyweight Reverse Lunge')).toBe('Shown: Bodyweight Reverse Lunge');
    expect(shownAs('DB Reverse Lunges', 'Dumbbell Reverse Lunge')).toBeNull();
    expect(shownAs('Pull-Ups (or Band-Assisted)', 'Pull-Ups')).toBeNull();
    expect(shownAs('Skull Crushers', undefined)).toBeNull();
  });

  it('explains every state that has no figure, and offers a retry only when it could help', () => {
    expect(stageMessage('failed').retry).toBe(true);
    expect(stageMessage('unsupported').retry).toBe(false);
    expect(stageMessage('missing').retry).toBe(false);
    expect(stageMessage('ready')).toBeNull();
  });

  it('keeps Tab inside the dialog', () => {
    expect(nextFocus(2, 3, false)).toBe(0);
    expect(nextFocus(0, 3, true)).toBe(2);
    expect(nextFocus(-1, 3, false)).toBe(0);
    expect(nextFocus(0, 0, false)).toBe(-1);
  });
});

describe('before anything loads', () => {
  const able = { DecompressionStream: class {} };

  it('calls a browser that cannot unpack the clips unsupported, with no retry', () => {
    expect(initialStatus('barbell-squat', {})).toBe('unsupported');
    expect(stageMessage(initialStatus('barbell-squat', {})).retry).toBe(false);
  });

  it('loads elsewhere, and says when there is no movement', () => {
    expect(initialStatus('barbell-squat', able)).toBe('loading');
    expect(initialStatus(null, able)).toBe('missing');
  });
});
