import { useEffect, useId, useRef } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import { FIELD, FOCUS_RING } from '../ui/styles';
import { percentTable } from '../../lib/liftBoard';
import LiftThumb from './LiftThumb';

/** One recorded max. Tapping the row opens its percent table, edit and delete. */
export default function MaxRow({
  lift,
  weight,
  body,
  showThumb,
  isOpen,
  isEditing,
  tempValue,
  onToggle,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onTempValueChange,
  onDelete,
}) {
  const detailId = useId();
  const inputId = useId();
  const editRef = useRef(null);
  const wasEditing = useRef(isEditing);

  // Saving or cancelling removes the form that had focus; hand it to the button that opened it.
  useEffect(() => {
    if (wasEditing.current && !isEditing) editRef.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing]);

  const submit = (event) => {
    event.preventDefault();
    onSaveEdit();
  };

  return (
    <li className="border-b border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={detailId}
        className={`w-full min-h-19 flex items-center gap-3 px-5 py-2 text-left -outline-offset-2 ${FOCUS_RING}`}
      >
        {showThumb && <LiftThumb lift={lift} body={body} />}
        <span className="min-w-0 flex-1 text-base font-semibold leading-snug break-words">{lift}</span>
        <span className="shrink-0 pl-2 type-figure text-[25px] font-bold">
          {weight}
          <span className="ml-1 text-sm font-normal text-ash">lb</span>
        </span>
        <ChevronDown aria-hidden="true" className={`w-5 h-5 shrink-0 text-ash motion-safe:transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div id={detailId} className="px-5 pb-4">
          <p className="border-t border-line pt-3 text-sm text-ash">Percent of your max, in lb</p>
          <dl aria-label={`Percentages of ${lift}`} className="grid grid-cols-6 border-b border-line pt-1 pb-3">
            {percentTable(weight).map((row) => (
              <div key={row.percent} className="flex flex-col-reverse items-center">
                <dt className="text-xs text-ash">{row.percent}%</dt>
                <dd className="type-figure text-[17px] font-semibold">{row.weight}</dd>
              </div>
            ))}
          </dl>

          {isEditing ? (
            <form
              onSubmit={submit}
              onKeyDown={(event) => { if (event.key === 'Escape') onCancelEdit(); }}
              className="mt-3"
            >
              <label htmlFor={inputId} className="block text-sm text-ash mb-1">One-rep max for {lift} (lb)</label>
              <div className="flex gap-2">
                <input
                  id={inputId}
                  type="number"
                  inputMode="numeric"
                  value={tempValue}
                  onChange={(event) => onTempValueChange(event.target.value)}
                  className={`${FIELD} min-w-0 flex-1 type-figure font-semibold`}
                  autoFocus
                />
                <Button type="submit" variant="primary">Save</Button>
                <Button variant="quiet" onClick={onCancelEdit}>Cancel</Button>
              </div>
            </form>
          ) : (
            <div className="mt-3 flex items-center justify-between gap-3">
              <button
                ref={editRef}
                type="button"
                onClick={onStartEdit}
                className={`min-h-11 px-5 rounded-control border border-edge font-semibold hover:bg-raise-2 ${FOCUS_RING}`}
              >
                Edit max
              </button>
              <Button
                variant="quiet"
                onClick={() => { if (confirm(`Delete your ${lift} max?`)) onDelete(); }}
                aria-label={`Delete ${lift}`}
                className="-mr-5"
              >
                <Trash2 aria-hidden="true" className="w-4 h-4" />
                Delete
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
