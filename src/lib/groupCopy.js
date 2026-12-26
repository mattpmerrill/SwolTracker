/**
 * The words of the Buddies screen about one thing, the workout group, so they are said once and the
 * same way. What members can see is what the database allows: the leader's program (only an owner
 * writes it, migration 047) and each other's name, picture and e-mail (buddy profiles policy and
 * get_group_members).
 */

export const GROUP_VISIBILITY =
  'Members follow the leader\u2019s program and log their own sets; only the leader changes the program. Leader and members can see each other\u2019s name, picture and e-mail address.';

export function groupTitle({ groupRole, groupLeader, groupName }) {
  if (groupRole === 'member') {
    return groupLeader?.group_name || `${groupLeader?.name || 'Your leader'}\u2019s group`;
  }
  return groupName || 'Your group';
}

export function inviteSentence({ groupRole, groupLeader }) {
  return groupRole === 'member'
    ? `Whoever accepts follows ${groupLeader?.name || 'your leader'}\u2019s program.`
    : 'Whoever accepts follows your program.';
}

export function memberCountLabel(count) {
  return `${count} member${count === 1 ? '' : 's'}`;
}

/** Why an invite cannot be accepted right now; '' when it can. */
export function inviteBlocker(groupRole) {
  if (groupRole === 'independent') return '';
  return groupRole === 'leader'
    ? 'You have members in your group. Remove them first to join another group.'
    : 'You are already in a group. Leave it first.';
}
