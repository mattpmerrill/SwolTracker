import { Trash2 } from 'lucide-react';
import IconButton from '../ui/IconButton';
import PersonRow from './PersonRow';

/**
 * List of buddies for independent users
 */
export default function BuddiesList({
  buddies,
  buddyProfiles,
  profiles,
  onRemove,
}) {
  if (!buddies?.length) return null;

  return (
    <section className="mt-6">
      <h3 className="text-[17px] font-semibold pb-1 border-b border-line">Buddies</h3>
      <ul>
        {buddies.map(buddyId => {
          const buddy = buddyProfiles?.[buddyId] || profiles[buddyId];
          if (!buddy) return null;

          return (
            <PersonRow key={buddyId} avatarUser={buddy} name={buddy.name} detail={buddy.email || 'Gym buddy'}>
              <IconButton
                className="-mr-3"
                label={`Remove ${buddy.name}`}
                onClick={() => {
                  if (confirm('Remove buddy?')) onRemove(buddyId);
                }}
              >
                <Trash2 aria-hidden="true" className="w-4 h-4" />
              </IconButton>
            </PersonRow>
          );
        })}
      </ul>
    </section>
  );
}
