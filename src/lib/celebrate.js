import confetti from 'canvas-confetti';

const COLOURS = ['--color-done', '--color-chad', '--color-ember', '--color-chalk'];

const MAX_MS = 3000;

/**
 * Confetti for a workout finished in full, and only that: a burst for every set or estimated PR wore
 * out. Drawn in the theme's colours; the library skips it when the device asks for reduced motion.
 */
export function celebrateWorkout() {
  const theme = getComputedStyle(document.documentElement);
  const colors = COLOURS.map((name) => theme.getPropertyValue(name).trim()).filter(Boolean);
  const shared = { colors, particleCount: 70, spread: 62, startVelocity: 48, ticks: 130, disableForReducedMotion: true };
  confetti({ ...shared, angle: 60, origin: { x: 0, y: 0.7 } });
  confetti({ ...shared, angle: 120, origin: { x: 1, y: 0.7 } });
  // The ticks above are frames, so a slow phone would keep it falling over whatever is opened next.
  setTimeout(() => confetti.reset(), MAX_MS);
}
