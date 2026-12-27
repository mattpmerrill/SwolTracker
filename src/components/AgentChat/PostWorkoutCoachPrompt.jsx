import { useState } from 'react';
import { Send, Loader2, X } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { FIELD, FOCUS_RING } from '../ui/styles';
import { getString, setString } from '../../utils/storage';
import { recordWeekSessionNote } from '../../lib/sessionNotes';

const DISMISS_PREFIX = 'swoltracker-postworkout-note:';

const QUICK_CHIPS = [
  { id: 'strong', label: 'Felt strong', text: 'Felt strong today. Energy and loads moved well.' },
  { id: 'form', label: 'Form focus', text: 'Want to focus on form next session — a few lifts felt off.' },
  { id: 'low', label: 'Low energy', text: 'Energy was low. Consider a lighter day or recovery if the trend continues.' },
  { id: 'progress', label: 'Ready to push', text: 'Hit all prescribed work. Ready to progress loads where it makes sense.' },
  { id: 'soreness', label: 'Sore / beat up', text: 'Still sore from prior sessions — flag for programming.' },
];

/**
 * Phase 3.6 — post-workout CTA to leave a note for the agent coach.
 * Shown when the current day is marked complete and the user has an agent key.
 * Dismissal is per week+day so it reappears next session.
 */
export default function PostWorkoutCoachPrompt({
  week,
  day,
  userId = null,
  focusLabel = null,
  sending = false,
  onSend,
  onOpenFullBoard,
}) {
  const dismissKey = `${DISMISS_PREFIX}${week}-${day}`;
  const [dismissed, setDismissed] = useState(() => getString(dismissKey) === '1');
  const [custom, setCustom] = useState('');
  const [activeChip, setActiveChip] = useState(null);

  if (dismissed) return null;

  const handleDismiss = () => {
    setString(dismissKey, '1');
    setDismissed(true);
  };

  const buildMessage = (chipText = null) => {
    const base = chipText || custom.trim();
    if (!base) return null;
    const header = focusLabel
      ? `Post-workout note — Week ${week} ${day} (${focusLabel}):`
      : `Post-workout note — Week ${week} ${day}:`;
    return `${header}\n${base}`;
  };

  const handleChip = async (chip) => {
    setActiveChip(chip.id);
    const msg = buildMessage(chip.text);
    const ok = await onSend?.(msg);
    if (ok) {
      await recordWeekSessionNote(week, day, chip.text, chip.label, userId);
      handleDismiss();
    }
    setActiveChip(null);
  };

  const handleSendCustom = async () => {
    const msg = buildMessage();
    if (!msg) return;
    const ok = await onSend?.(msg);
    if (ok) {
      await recordWeekSessionNote(week, day, custom.trim(), null, userId);
      setCustom('');
      handleDismiss();
    }
  };

  return (
    <div className="mt-4 mb-4 border-y border-line py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base font-semibold text-chalk">How was training?</p>
          <p className="text-sm text-ash text-pretty">Your agent reads this note at its next check-in.</p>
        </div>
        <IconButton label="Dismiss" onClick={handleDismiss} className="-mr-3 -mt-1">
          <X aria-hidden="true" className="w-4 h-4" />
        </IconButton>
      </div>

      <div className="flex flex-wrap gap-2 my-3">
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip.id}
            type="button"
            disabled={sending}
            onClick={() => handleChip(chip)}
            className={`min-h-11 px-4 rounded-full text-sm font-semibold border transition-colors disabled:opacity-50 ${FOCUS_RING} ${
              activeChip === chip.id
                ? 'bg-chalk border-chalk text-ground'
                : 'border-edge text-chalk hover:bg-raise-2'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSendCustom();
            }
          }}
          placeholder="Or type a quick note"
          aria-label="Quick note for your coach"
          maxLength={500}
          disabled={sending}
          className={`${FIELD} flex-1 min-w-0 disabled:opacity-50`}
        />
        <Button aria-label="Send note" onClick={handleSendCustom} disabled={sending || !custom.trim()}>
          {sending ? <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" /> : <Send aria-hidden="true" className="w-5 h-5" />}
        </Button>
      </div>

      {onOpenFullBoard && (
        <Button variant="quiet" onClick={onOpenFullBoard} className="-ml-5 mt-1">Open full Coach Board</Button>
      )}
    </div>
  );
}
