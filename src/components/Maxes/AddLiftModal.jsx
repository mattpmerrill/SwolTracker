import { useId } from 'react';
import { X } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { FIELD } from '../ui/styles';

/**
 * Modal for adding a new 1RM lift
 */
export default function AddLiftModal({
  isOpen,
  liftName,
  liftWeight,
  onLiftNameChange,
  onLiftWeightChange,
  onAdd,
  onClose,
}) {
  const titleId = useId();
  const nameId = useId();
  const weightId = useId();
  if (!isOpen) return null;

  const incomplete = !liftName.trim() || !liftWeight;
  const submit = (event) => {
    event.preventDefault();
    if (!incomplete) onAdd();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-ground/80 flex items-end sm:items-center justify-center"
      onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg max-h-[92dvh] overflow-y-auto bg-raise border border-line rounded-t-sheet sm:rounded-sheet px-5 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 id={titleId} className="type-title text-xl">Add a lift</h2>
          <IconButton label="Close" onClick={onClose} className="-mr-2">
            <X aria-hidden="true" className="w-5 h-5" />
          </IconButton>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor={nameId} className="text-sm text-ash mb-1 block">Lift name</label>
            <input
              id={nameId}
              type="text"
              value={liftName}
              onChange={(e) => onLiftNameChange(e.target.value)}
              placeholder="e.g. Sumo Deadlift"
              className={FIELD}
            />
          </div>
          <div>
            <label htmlFor={weightId} className="text-sm text-ash mb-1 block">One-rep max (lb)</label>
            <input
              id={weightId}
              type="number"
              inputMode="numeric"
              value={liftWeight}
              onChange={(e) => onLiftWeightChange(e.target.value)}
              placeholder="e.g. 315"
              className={`${FIELD} type-figure`}
            />
          </div>
          <Button type="submit" variant="primary" disabled={incomplete} className="w-full">Add lift</Button>
        </form>
      </div>
    </div>
  );
}
