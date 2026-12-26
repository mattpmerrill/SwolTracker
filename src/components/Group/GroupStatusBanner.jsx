import { Check, Pencil, X } from 'lucide-react';
import AvatarDisplay from '../Profile/AvatarDisplay';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { FIELD } from '../ui/styles';
import { groupTitle, memberCountLabel } from '../../lib/groupCopy';

/**
 * The group a member follows, with the way out. onLeave asks for confirmation itself.
 */
export function MemberStatusBanner({ groupLeader, onLeave }) {
  return (
    <section className="mt-5">
      <div className="flex items-center gap-3">
        <AvatarDisplay user={groupLeader} size="md" className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-xl font-semibold leading-snug break-words">{groupTitle({ groupRole: 'member', groupLeader })}</p>
          <p className="text-sm text-ash break-words">Led by {groupLeader?.name}. You are a member.</p>
        </div>
      </div>
      <Button variant="danger" onClick={onLeave} className="-ml-5 mt-1">Leave group</Button>
    </section>
  );
}

/**
 * The leader's group: its name (editable) and size.
 */
export function LeaderStatusBanner({
  groupName,
  memberCount,
  isEditing,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onNameChange,
}) {
  return (
    <section className="mt-5">
      {isEditing ? (
        <div className="flex items-center gap-1">
          <input
            type="text"
            aria-label="Group name"
            value={groupName}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="Group name"
            className={`${FIELD} min-w-0 flex-1`}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onSaveEdit();
              } else if (e.key === 'Escape') {
                onCancelEdit();
              }
            }}
          />
          <IconButton label="Save group name" onClick={onSaveEdit}>
            <Check aria-hidden="true" className="w-5 h-5" />
          </IconButton>
          <IconButton label="Cancel" onClick={onCancelEdit}>
            <X aria-hidden="true" className="w-5 h-5" />
          </IconButton>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <p className="min-w-0 text-xl font-semibold leading-snug break-words">{groupTitle({ groupRole: 'leader', groupName })}</p>
          <IconButton label="Edit group name" onClick={onStartEdit}>
            <Pencil aria-hidden="true" className="w-4 h-4" />
          </IconButton>
        </div>
      )}
      <p className="text-sm text-ash">{memberCountLabel(memberCount)}. You are the leader.</p>
    </section>
  );
}
