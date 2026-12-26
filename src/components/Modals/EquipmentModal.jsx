import Button from '../ui/Button';
import Sheet from '../ui/Sheet';
import { FIELD } from '../ui/styles';

/**
 * Modal for adding new equipment
 */
export default function EquipmentModal({
  isOpen,
  equipmentName,
  onNameChange,
  onAdd,
  onClose,
}) {
  if (!isOpen) return null;

  return (
    <Sheet title="Add equipment" closeLabel="Close" onClose={onClose}>
      <div className="pt-5 space-y-3">
        <input
          type="text"
          value={equipmentName}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder="Equipment name"
          aria-label="Equipment name"
          className={FIELD}
        />
        <Button variant="primary" onClick={onAdd} disabled={!equipmentName.trim()} className="w-full">
          Add equipment
        </Button>
      </div>
    </Sheet>
  );
}
