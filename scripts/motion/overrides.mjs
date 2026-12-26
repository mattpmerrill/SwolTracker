// Per-movement fixes to the still picture, found by looking at the contact sheets.
//   az, el  camera direction in degrees (az 0 looks at the front of the body, 180 at its back)
//   at      which frame to show, as a fraction of the clip
//   low     show the frame where the body is lowest
const turned = (az, ...ids) => Object.fromEntries(ids.map((id) => [id, { az }]));

export const OVERRIDES = {
  // Seen from the front or back, the legs and handle hide the movement.
  ...Object.fromEntries(
    [
      'walking-lunge', 'dumbbell-walking-lunges', 'barbell-walking-lunge', 'kettlebell-walking-lunges',
      'walking-lunge-with-twist', 'bodyweight-reverse-lunge', 'barbell-reverse-lunge', 'dumbbell-reverse-lunge',
      'dumbbell-goblet-reverse-lunge', 'bodyweight-alternating-reverse-lunges',
    ].map((id) => [id, { az: 70, low: true }]),
  ),
  ...turned(75, 'steady-state-rowing-machine', 'rowing-intervals', 'rowing-sprint', 'bench-dips'),
  ...turned(115, 'cable-bar-pushdown', 'cable-rope-pushdown'),
  // At lockout a deadlift looks like someone standing: show the bar on the floor.
  'barbell-deadlift': { at: 0, az: 55 },
  // The plate hides the hips from the default angle.
  ...turned(35, 'barbell-hip-thrust'),
  // Curled forward, the abs only show from the side.
  ...turned(80, 'kneeling-cable-crunch'),
  // The wall stands between the camera and the body.
  ...turned(65, 'wall-ball'),
};
