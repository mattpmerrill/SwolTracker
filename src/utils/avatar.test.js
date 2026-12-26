import { describe, expect, it } from 'vitest';
import { AVATAR_CHOICES, DEFAULT_AVATAR, avatarView, initialsOf } from './avatar';

describe('avatarView', () => {
  it('shows a photo over anything else', () => {
    expect(avatarView({ avatar_url: 'https://example.com/a.png', avatar: AVATAR_CHOICES[0] }))
      .toMatchObject({ kind: 'photo', src: 'https://example.com/a.png' });
    expect(avatarView({ avatar: 'https://example.com/b.png' })).toMatchObject({ kind: 'photo' });
  });

  it('keeps a saved emoji', () => {
    expect(avatarView({ name: 'Sam Lee', avatar: AVATAR_CHOICES[0] }))
      .toMatchObject({ kind: 'emoji', text: AVATAR_CHOICES[0] });
  });

  it('turns the default, or nothing, into initials', () => {
    for (const avatar of [DEFAULT_AVATAR, null, undefined, '']) {
      expect(avatarView({ name: 'Sam Lee', avatar })).toMatchObject({ kind: 'initials', text: 'SL' });
    }
    expect(avatarView({ name: 'Sam Lee', display_name: 'Riley', avatar: null }).text).toBe('R');
  });

  it('never offers the default as a choice, so a picked emoji is always shown', () => {
    expect(AVATAR_CHOICES).not.toContain(DEFAULT_AVATAR);
  });

  it('copes with a missing name', () => {
    expect(initialsOf('')).toBe('?');
    expect(initialsOf(undefined)).toBe('?');
    expect(initialsOf('sam.j.lee')).toBe('SL');
  });
});
