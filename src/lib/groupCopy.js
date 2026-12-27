/**
 * The words of the Buddies screen about one thing, the workout group, so they are said once and the
 * same way. What members can see is what the database allows since migration 050: each other's name
 * and picture (get_group_members), and whether today's workout is done or skipped. Profiles, logged
 * sets, maxes and e-mail addresses of other people cannot be read.
 */

export const GROUP_VISIBILITY =
  'Members follow the leader\u2019s program and log their own sets. People in your group see your name, your picture and whether you trained.';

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
