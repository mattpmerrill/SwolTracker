import { useState } from 'react';
import { X } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { getString, setString } from '../../utils/storage';
import { describeNoteDay } from '../../utils/noteText';

const DISMISSED_KEY = 'swoltracker-dismissed-coach-note';

/**
 * Small card on the workout screen showing the latest coach note.
 * Dismissal is keyed to the note's id, so dismissing hides the card until
 * a new coach note arrives (which will have a different id).
 */
export default function CoachNoteCard({ note, onOpenChat }) {
  const [dismissedId, setDismissedId] = useState(() => getString(DISMISSED_KEY));

  if (!note || dismissedId === note.id) return null;

  const handleDismiss = () => {
    setString(DISMISSED_KEY, note.id);
    setDismissedId(note.id);
  };

  const label = note.message_type === 'weekly_review' ? 'Weekly review' : 'Program update';

  // Clean up literal \n and markdown for the preview
  const cleaned = note.content.replace(/\\n/g, ' ').replace(/\*\*/g, '');
  const truncated = cleaned.length > 120
    ? cleaned.slice(0, 120).trimEnd() + '...'
    : cleaned;

  return (
    <div className="border-t border-line pt-1 pb-1">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-ash">
          <span className="font-semibold text-chalk">{label}</span>
          <span className="ml-2">{describeNoteDay(note.message_created_at)}</span>
        </p>
        <IconButton label="Dismiss coach note" onClick={handleDismiss} className="-mr-3">
          <X aria-hidden="true" className="w-4 h-4" />
        </IconButton>
      </div>
      <p className="text-base leading-relaxed text-chalk break-words max-w-[65ch]">{truncated}</p>
      <Button variant="quiet" onClick={onOpenChat} className="-ml-5">Read more</Button>
    </div>
  );
}
