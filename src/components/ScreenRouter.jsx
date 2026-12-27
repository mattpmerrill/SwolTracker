import WorkoutScreen from '../screens/WorkoutScreen';
import { lazyWithBoundary } from './lazyWithBoundary';

// Workout is the cold-open screen and stays in the entry chunk; the other
// tabs load on first visit so the first paint isn't paying for them.
const MaxesScreen = lazyWithBoundary(() => import('../screens/MaxesScreen'), 'Maxes');
const ProgressScreen = lazyWithBoundary(() => import('../screens/ProgressScreen'), 'Progress');
const BuddiesScreen = lazyWithBoundary(() => import('../screens/BuddiesScreen'), 'Buddies');

/**
 * Dispatches to the active tab's screen. Pass-through for all screen props.
 */
export default function ScreenRouter({ activeTab, workoutProps, maxesProps, progressProps, buddiesProps }) {
  switch (activeTab) {
    case 'workout':
      return <WorkoutScreen {...workoutProps} />;
    case 'maxes':
      return <MaxesScreen {...maxesProps} />;
    case 'progress':
      return <ProgressScreen {...progressProps} />;
    case 'buddies':
      return <BuddiesScreen {...buddiesProps} />;
    default:
      return null;
  }
}
