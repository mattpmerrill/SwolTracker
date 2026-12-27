// Pure helpers for reading coach notes and chat replies: split text into paragraphs and simple lists,
// and say when a note was written in plain words. No React, no HTML: the view renders text nodes only.

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;

/** Agents sometimes send a literal backslash-n instead of a newline. */
const normalize = (text) => String(text ?? '').replace(/\\n/g, '\n').replace(/\r\n?/g, '\n');

/**
 * [{ type: 'paragraph', lines }, { type: 'heading', text }, { type: 'list', ordered, start, items }]
 * A blank line ends a paragraph or a list; a single newline inside a paragraph is kept.
 */
export function parseNote(text) {
  const blocks = [];
  let open = null;
  for (const line of normalize(text).split('\n')) {
    if (!line.trim()) { open = null; continue; }
    const heading = HEADING.exec(line);
    if (heading) { blocks.push({ type: 'heading', text: heading[1] }); open = null; continue; }
    const bullet = BULLET.exec(line);
    const number = bullet ? null : NUMBER.exec(line);
    if (bullet || number) {
      const ordered = Boolean(number);
      if (open?.type !== 'list' || open.ordered !== ordered) {
        open = { type: 'list', ordered, start: number ? Number(number[1]) : 1, items: [] };
        blocks.push(open);
      }
      open.items.push(bullet ? bullet[1] : number[2]);
      continue;
    }
    // An indented line under a list item continues that item.
    if (open?.type === 'list' && /^\s{2,}/.test(line)) { open.items[open.items.length - 1] += ` ${line.trim()}`; continue; }
    if (open?.type !== 'paragraph') { open = { type: 'paragraph', lines: [] }; blocks.push(open); }
    open.lines.push(line);
  }
  return blocks;
}

/** [{ bold, text }] for **bold** runs; everything else is plain text. */
export function splitBold(text) {
  return String(text ?? '')
    .split(/(\*\*[^*]+\*\*)/g)
    .filter(Boolean)
    .map((part) => (part.length > 4 && part.startsWith('**') && part.endsWith('**')
      ? { bold: true, text: part.slice(2, -2) }
      : { bold: false, text: part }));
}

/** The words of a note on one line, without heading or list marks, cut at a word. For previews. */
export function previewNote(text, max = 120) {
  const plain = parseNote(text)
    .flatMap((block) => (block.type === 'paragraph' ? block.lines : block.type === 'list' ? block.items : [`${block.text}:`]))
    .map((line) => splitBold(line).map((part) => part.text).join('').trim())
    .join(' ');
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > max / 2 ? space : max).trimEnd()}...`;
}

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** "Today", "Yesterday", "Tuesday", "Sep 28" or "Sep 28, 2025", in the reader's own time zone. */
export function describeNoteDay(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  // Rounded, because a day next to a clock change is 23 or 25 hours long.
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return date.toLocaleDateString('en-US', { weekday: 'long' });
  const year = date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' };
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year });
}

/** The day plus the time: "Yesterday at 5:30 PM". */
export function describeNoteTime(value, now = new Date()) {
  const day = describeNoteDay(value, now);
  if (!day) return '';
  return `${day} at ${new Date(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

// The most empty space, as a share of the view, worth adding to open on a whole note.
const ROOM_FOR_WHOLE_NOTE = 0.2;

/**
 * Where a notes list opens: at the newest notes, but never through a line of an older one. A whole
 * note goes to the top when that leaves little empty space below; otherwise a line of text does. A
 * newest note taller than the view opens at its first line.
 *
 * `notes` and `blocks` are the scroll positions that put each note, or each line of text, at the
 * top, in order. `room` is the space to add below so `top` can be reached.
 */
export function openingScroll({ notes, blocks = [], viewport, height }) {
  const end = height - viewport;
  if (end <= 0 || !notes.length) return { top: 0, room: 0 };
  const newest = notes[notes.length - 1];
  const whole = notes.find((value) => value >= end);
  let top = whole ?? newest;
  if (whole !== undefined && whole - end > viewport * ROOM_FOR_WHOLE_NOTE) {
    top = blocks.find((value) => value >= end) ?? whole;
  }
  return { top, room: Math.max(0, top - end) };
}
