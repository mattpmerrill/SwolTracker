import { Loader2, Search } from 'lucide-react';
import { FIELD, FOCUS_RING } from '../ui/styles';
import { groupTitle, inviteSentence } from '../../lib/groupCopy';
import PersonRow from './PersonRow';

const ACTION = `shrink-0 min-h-11 px-4 rounded-control border border-edge text-sm font-semibold hover:bg-raise-2 ${FOCUS_RING}`;

/**
 * Search and invite users to group
 */
export default function BuddySearch({
  searchTerm,
  searchResults,
  searchLoading,
  currentUser,
  profiles,
  groupRole,
  groupLeader,
  groupName,
  onSearchChange,
  onSendInvite,
  onAcceptRequest,
}) {
  const myProfile = profiles[currentUser] || {};

  return (
    <section className="mt-8">
      <h3 className="text-[17px] font-semibold">
        {groupRole === 'independent' ? 'Invite someone' : `Invite to ${groupTitle({ groupRole, groupLeader, groupName })}`}
      </h3>
      <p className="mt-1 mb-3 text-sm text-ash">{inviteSentence({ groupRole, groupLeader })}</p>

      <div className="relative">
        <Search aria-hidden="true" className="w-5 h-5 text-ash absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          aria-label="Search by name or full e-mail address"
          placeholder="Name or full e-mail address"
          className={`${FIELD} !pl-10 !pr-10`}
        />
        {searchLoading && (
          <Loader2 role="status" aria-label="Searching" className="w-5 h-5 text-ash motion-safe:animate-spin absolute right-3 top-3.5" />
        )}
      </div>

      {searchTerm.trim() && (
        <>
          <ul className="mt-1">
            {(searchResults ?? []).map(p => {
              const userId = p.user_id || p.id;
              const userName = p.name;
              const isBuddy = myProfile.buddies?.includes(userId);
              const isPending = myProfile.sentRequests?.some(r => r.to === userId);
              const incomingReq = myProfile.receivedRequests?.find(r => r.from === userId);

              return (
                <PersonRow key={userId} avatarUser={p} size="sm" name={userName} detail={p.email}>
                  {isBuddy ? (
                    <span className="shrink-0 text-sm text-ash">In your group</span>
                  ) : isPending ? (
                    <button type="button" disabled className="shrink-0 min-h-11 px-1 text-sm text-ash cursor-not-allowed">
                      Invite sent
                    </button>
                  ) : incomingReq ? (
                    <button
                      type="button"
                      onClick={() => onAcceptRequest(incomingReq.id, userId, userName, p.avatar)}
                      className={ACTION}
                    >
                      Accept request
                    </button>
                  ) : (
                    <button type="button" onClick={() => onSendInvite(userId, userName, p.avatar)} className={ACTION}>
                      Send invite
                    </button>
                  )}
                </PersonRow>
              );
            })}
          </ul>
          {searchResults === null && !searchLoading && (
            <p role="alert" className="py-3 text-sm text-warn">Search is not working right now. Try again in a minute.</p>
          )}
          {searchResults?.length === 0 && !searchLoading && (
            <p className="py-3 text-sm text-ash">No one found.</p>
          )}
        </>
      )}
    </section>
  );
}
