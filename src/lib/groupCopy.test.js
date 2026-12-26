import { describe, expect, it } from 'vitest';
import { GROUP_VISIBILITY, groupTitle, inviteBlocker, inviteSentence, memberCountLabel } from './groupCopy';

describe('group wording', () => {
  it('names the group the lifter is in', () => {
    expect(groupTitle({ groupRole: 'member', groupLeader: { name: 'Sam' } })).toBe('Sam\u2019s group');
    expect(groupTitle({ groupRole: 'member', groupLeader: { name: 'Sam', group_name: 'Early crew' } })).toBe('Early crew');
    expect(groupTitle({ groupRole: 'leader', groupName: '' })).toBe('Your group');
  });

  it('says whose program an invite leads to', () => {
    expect(inviteSentence({ groupRole: 'member', groupLeader: { name: 'Sam' } })).toContain('Sam\u2019s program');
    expect(inviteSentence({ groupRole: 'independent' })).toContain('your program');
  });

  it('says what the group sees, and claims nothing that is private', () => {
    expect(GROUP_VISIBILITY).toContain('see your name, your picture and whether you trained.');
    expect(GROUP_VISIBILITY).not.toMatch(/e-mail|weight|\bage\b|maxes|workouts/i);
  });

  it('counts members and explains a blocked invite', () => {
    expect([memberCountLabel(1), memberCountLabel(2)]).toEqual(['1 member', '2 members']);
    expect(inviteBlocker('independent')).toBe('');
    expect(inviteBlocker('leader')).toContain('Remove them first');
    expect(inviteBlocker('member')).toContain('Leave it first');
  });
});
