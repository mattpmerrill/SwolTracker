import { Plus } from 'lucide-react';
import { MaxRow } from '../components/Maxes';
import Button from '../components/ui/Button';
import { findMotion, figureBody } from '../lib/exerciseMotion';
import { anyHasFigure, buildMaxRows } from '../lib/liftBoard';

/**
 * Maxes (1RM) tab screen composition
 */
export default function MaxesScreen({
  user,
  editingMax,
  tempMaxValue,
  selectedReferenceExercise,
  onSelectReference,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onTempValueChange,
  onDeleteLift,
  onOpenAddLift,
}) {
  const rows = buildMaxRows(user?.maxes);
  const showThumb = anyHasFigure(rows, findMotion);
  const body = figureBody(user);

  // One row is open at a time. Leaving a row drops its unsaved edit.
  const toggle = (lift, isOpen) => {
    if (editingMax !== null) onCancelEdit();
    onSelectReference(isOpen ? null : lift);
  };

  return (
    <div className="mx-auto max-w-xl">
      <div className="flex items-start justify-between gap-3">
        <h2 className="type-title text-[32px]">Maxes</h2>
        {rows.length > 0 && (
          <Button onClick={onOpenAddLift} className="!min-h-11 !px-4 -mt-1.5">
            <Plus aria-hidden="true" className="w-4 h-4" />
            Add a lift
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="mt-6 border-t border-line pt-6">
          <p className="text-xl font-semibold">No maxes yet</p>
          <p className="mt-1 mb-5 max-w-prose text-ash">
            Add the heaviest weight you can lift once. Percentage sets in your program are worked out from it.
          </p>
          <Button variant="primary" onClick={onOpenAddLift}>Add a lift</Button>
        </div>
      ) : (
        <>
          <p className="mt-2 max-w-prose text-sm text-ash text-pretty">
            Your one-rep maxes. Percentage sets are worked out from these.
          </p>
          <ul className="mt-4 -mx-5 border-t border-line">
            {rows.map(({ lift, weight }) => {
              const isOpen = selectedReferenceExercise === lift || editingMax === lift;
              return (
                <MaxRow
                  key={lift}
                  lift={lift}
                  weight={weight}
                  body={body}
                  showThumb={showThumb}
                  isOpen={isOpen}
                  isEditing={editingMax === lift}
                  tempValue={tempMaxValue}
                  onToggle={() => toggle(lift, isOpen)}
                  onStartEdit={() => onStartEdit(lift, weight)}
                  onSaveEdit={() => onSaveEdit(lift, tempMaxValue)}
                  onCancelEdit={onCancelEdit}
                  onTempValueChange={onTempValueChange}
                  onDelete={() => onDeleteLift(lift)}
                />
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
