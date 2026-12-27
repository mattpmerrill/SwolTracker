import AvatarDisplay from '../Profile/AvatarDisplay';
import Button from '../ui/Button';
import { inviteBlocker } from '../../lib/groupCopy';

/**
 * Pending group invites section
 */
export default function GroupInvites({
  invites,
  profiles,
  groupRole,
  onAccept,
  onDecline,
}) {
  if (!invites?.length) return null;
  const blocker = inviteBlocker(groupRole);

  return (
    <section className="mt-6">
      <h3 className="text-[17px] font-semibold pb-1 border-b border-line">
        Invites <span className="type-figure text-ash">{invites.length}</span>
      </h3>
      <ul>
        {invites.map((req, index) => {
          const requester = { ...profiles[req.from], ...req };
          const requesterName = requester.name || 'Unknown';

          return (
            <li key={req.from} className="py-4 border-b border-line">
              <div className="flex items-center gap-3">
                <AvatarDisplay user={requester} size="md" className="shrink-0" />
                <p className="min-w-0 font-semibold break-words text-balance">{requesterName} invited you to their group</p>
              </div>
              <p className="mt-2 max-w-prose text-sm text-pretty">
                Accepting replaces your workouts with {requesterName}&rsquo;s program. You cannot plan your own
                until you leave the group.
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  variant={index === 0 && !blocker ? 'primary' : 'secondary'}
                  onClick={() => onAccept(req.id, req.from, requesterName, requester.avatar)}
                  disabled={Boolean(blocker)}
                  className="flex-1 sm:flex-none"
                >
                  Accept and follow
                </Button>
                <Button variant="quiet" onClick={() => onDecline(req.id, req.from)}>Decline</Button>
              </div>
              {blocker && <p className="mt-2 text-sm text-ash">{blocker}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
