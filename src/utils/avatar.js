/** Stored on every profile until the person picks something else, so it means "nothing chosen". */
export const DEFAULT_AVATAR = '💪';

/** The emoji a person can pick in place of a photo. */
export const AVATAR_CHOICES = ['🔥', '⚡', '🏋️', '💥', '🦾', '🎯', '🚀', '⭐', '🏆'];

/** First letter of the first and last word; an e-mail-style name gives its first letter. */
export function initialsOf(name) {
  const words = String(name ?? '').trim().split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]];
  return letters.map((word) => Array.from(word)[0].toUpperCase()).join('');
}

/** What to draw for a person: their photo, the emoji they saved, or their initials. */
export function avatarView(user) {
  const name = user?.display_name || user?.name || '';
  const saved = user?.avatar || '';
  // Before a profile row is read, `avatar` can hold the sign-in provider's picture URL.
  const src = user?.avatar_url || (/^https?:\/\//.test(saved) ? saved : '');
  if (src) return { kind: 'photo', src, name };
  if (saved && saved !== DEFAULT_AVATAR) return { kind: 'emoji', text: saved, name };
  return { kind: 'initials', text: initialsOf(name), name };
}
