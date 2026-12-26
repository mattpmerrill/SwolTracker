import { describe, it, expect } from 'vitest';
import { describeNoteDay, describeNoteTime, parseNote, previewNote, splitBold, openingScroll } from './noteText';

describe('parseNote', () => {
  it('keeps paragraphs, single line breaks and simple lists', () => {
    expect(parseNote('Good week.\\nBench moved.\n\n- Squat\n- Press\n  slowly\n\n2) Row\n3) Curl')).toEqual([
      { type: 'paragraph', lines: ['Good week.', 'Bench moved.'] },
      { type: 'list', ordered: false, start: 1, items: ['Squat', 'Press slowly'] },
      { type: 'list', ordered: true, start: 2, items: ['Row', 'Curl'] },
    ]);
  });

  it('reads a markdown heading and leaves markup as text', () => {
    expect(parseNote('## Wins\n<img src=x onerror=alert(1)>')).toEqual([
      { type: 'heading', text: 'Wins' },
      { type: 'paragraph', lines: ['<img src=x onerror=alert(1)>'] },
    ]);
  });

  it('does not take a bold line or a number for a list', () => {
    expect(parseNote('**Note**\n185 lb felt fine')).toEqual([{ type: 'paragraph', lines: ['**Note**', '185 lb felt fine'] }]);
  });
});

describe('previewNote', () => {
  it('drops the marks and cuts at a word', () => {
    expect(previewNote('## Week\n- **Bench** up')).toBe('Week: Bench up');
    expect(previewNote('alpha bravo charlie', 13)).toBe('alpha bravo...');
  });
});

describe('splitBold', () => {
  it('marks only closed bold runs', () => {
    expect(splitBold('a **b** **c')).toEqual([
      { bold: false, text: 'a ' }, { bold: true, text: 'b' }, { bold: false, text: ' **c' },
    ]);
  });
});

describe('describeNoteDay', () => {
  const now = new Date(2026, 9, 1, 12, 0);
  it('says the day in words', () => {
    expect(describeNoteDay(new Date(2026, 9, 1, 1, 0), now)).toBe('Today');
    expect(describeNoteDay(new Date(2026, 8, 30, 23, 0), now)).toBe('Yesterday');
    expect(describeNoteDay(new Date(2026, 8, 28, 9, 0), now)).toBe('Monday');
    expect(describeNoteDay(new Date(2026, 8, 1, 9, 0), now)).toBe('Sep 1');
    expect(describeNoteDay(new Date(2025, 8, 1, 9, 0), now)).toBe('Sep 1, 2025');
    expect(describeNoteDay('not a date', now)).toBe('');
  });
  it('adds the time', () => {
    expect(describeNoteTime(new Date(2026, 9, 1, 17, 30), now)).toBe('Today at 5:30 PM');
  });
});

describe('openingScroll', () => {
  it('stays at the top when everything fits', () => {
    expect(openingScroll({ notes: [0, 200], viewport: 600, height: 500 })).toEqual({ top: 0, room: 0 });
  });

  it('opens on a whole note when that costs little empty space', () => {
    // Scrolling to the end (100) would cut the first note; the second is only 70 further.
    expect(openingScroll({ notes: [0, 170, 300], blocks: [0, 40, 110], viewport: 600, height: 700 }))
      .toEqual({ top: 170, room: 70 });
  });

  it('opens on a line of text when a whole note would leave the view half empty', () => {
    expect(openingScroll({ notes: [0, 400], blocks: [0, 40, 90, 160, 400], viewport: 600, height: 680 }))
      .toEqual({ top: 90, room: 10 });
  });

  it('opens a newest note taller than the view at its first line', () => {
    expect(openingScroll({ notes: [0, 200], blocks: [0, 200, 600], viewport: 400, height: 900 }))
      .toEqual({ top: 200, room: 0 });
  });
});
