// STUB: the motion worker replaces the bodies, not the signatures.

/** { id } of the library movement for a program's exercise name, or null when none is a true match. */
export function findMotion(_name) {
  return null;
}

/** Which body to draw for a user profile. */
export function figureBody(user) {
  return user?.gender === 'female' ? 'female' : 'male';
}
