import { X } from 'lucide-react';
import IconButton from '../ui/IconButton';
import PersonRow from './PersonRow';

/**
 * List of group members (for leaders). onRemove asks for confirmation itself (useBuddyActions).
 */
export default function GroupMembersList({ members, onRemove }) {
  if (!members?.length) return null;

  return (
    <section className="mt-6">
      <h3 className="text-[17px] font-semibold pb-1 border-b border-line">Members</h3>
      <ul>
        {members.map(member => (
          <PersonRow
            key={member.member_id}
            avatarUser={{
              avatar: member.member_avatar,
              avatar_url: member.member_avatar_url,
              name: member.member_name,
            }}
            name={member.member_name}
            detail={member.member_email}
          >
            <IconButton className="-mr-3" label={`Remove ${member.member_name}`} onClick={() => onRemove(member.member_id)}>
              <X aria-hidden="true" className="w-4 h-4" />
            </IconButton>
          </PersonRow>
        ))}
      </ul>
    </section>
  );
}
