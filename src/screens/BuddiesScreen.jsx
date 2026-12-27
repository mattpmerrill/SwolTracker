import {
  MemberStatusBanner,
  LeaderStatusBanner,
  GroupMembersList,
  GroupInvites,
  BuddySearch,
  BuddiesList,
} from '../components/Group';
import { GROUP_VISIBILITY } from '../lib/groupCopy';

/**
 * Buddies/Group tab screen composition
 */
export default function BuddiesScreen({
  currentUser,
  user,
  profiles,
  groupRole,
  groupLeader,
  groupMembers,
  groupName,
  editingGroupName,
  buddiesSearch,
  searchResults,
  searchLoading,
  onLeaveGroup,
  onRemoveMember,
  onStartEditGroupName,
  onSaveGroupName,
  onCancelEditGroupName,
  onGroupNameChange,
  onAcceptInvite,
  onDeclineInvite,
  onSearchChange,
  onSendInvite,
  onRemoveBuddy,
}) {
  return (
    <div className="@container mx-auto max-w-3xl">
      <h2 className="type-title text-[32px]">Workout group</h2>
      <div className="grid items-start @3xl:grid-cols-2 @3xl:gap-x-12">
        <div className="min-w-0">
          {/* Member Status Banner */}
          {groupRole === 'member' && groupLeader && (
            <MemberStatusBanner
              groupLeader={groupLeader}
              onLeave={onLeaveGroup}
            />
          )}

          {/* Leader Status Banner */}
          {groupRole === 'leader' && (
            <LeaderStatusBanner
              groupName={groupName}
              memberCount={groupMembers.length}
              isEditing={editingGroupName}
              onStartEdit={onStartEditGroupName}
              onSaveEdit={onSaveGroupName}
              onCancelEdit={onCancelEditGroupName}
              onNameChange={onGroupNameChange}
            />
          )}

          {/* Empty state for independent users */}
          {groupRole === 'independent' && !user.buddies?.length && !user.receivedRequests?.length && (
            <p className="mt-5 text-xl font-semibold">You are not in a group yet.</p>
          )}

          <p className="mt-2 max-w-prose text-sm text-ash text-pretty">{GROUP_VISIBILITY}</p>

          {/* Group Members List (for leaders) */}
          {groupRole === 'leader' && groupMembers.length > 0 && (
            <GroupMembersList
              members={groupMembers}
              onRemove={onRemoveMember}
            />
          )}

          {/* Leader with no loaded members — should be rare after migration 033 */}
          {groupRole === 'leader' && groupMembers.length === 0 && (
            <p className="mt-6 border-y border-line py-4 text-sm text-ash">
              No group members loaded yet. If someone already accepted your invite, refresh the page. You can also send
              the invite again below.
            </p>
          )}

          {/* Group Invites */}
          {user.receivedRequests?.length > 0 && (
            <GroupInvites
              invites={user.receivedRequests}
              profiles={profiles}
              groupRole={groupRole}
              onAccept={onAcceptInvite}
              onDecline={onDeclineInvite}
            />
          )}

          {/* Buddies List (for independent users) */}
          {user.buddies?.length > 0 && groupRole === 'independent' && (
            <BuddiesList
              buddies={user.buddies}
              buddyProfiles={user.buddyProfiles}
              profiles={profiles}
              onRemove={onRemoveBuddy}
            />
          )}
        </div>
        <div className="min-w-0">
          {/* Search and Invite */}
          <BuddySearch
            searchTerm={buddiesSearch}
            searchResults={searchResults}
            searchLoading={searchLoading}
            currentUser={currentUser}
            profiles={profiles}
            groupRole={groupRole}
            groupLeader={groupLeader}
            groupName={groupName}
            onSearchChange={onSearchChange}
            onSendInvite={onSendInvite}
            onAcceptRequest={onAcceptInvite}
          />
        </div>
      </div>
    </div>
  );
}
