import { Suspense } from 'react';
import WorkoutScreen from '../screens/WorkoutScreen';
import Spinner from './ui/Spinner';
import { lazyWithBoundary } from './lazyWithBoundary';

// Workout is the cold-open screen and stays in the entry chunk; the other
// tabs load on first visit so the first paint isn't paying for them.
const MaxesScreen = lazyWithBoundary(() => import('../screens/MaxesScreen'), 'Maxes');
const ProgressScreen = lazyWithBoundary(() => import('../screens/ProgressScreen'), 'Progress');
const BuddiesScreen = lazyWithBoundary(() => import('../screens/BuddiesScreen'), 'Buddies');

function ScreenFallback() {
  return (
    <div className="py-16 flex justify-center text-ash">
      <Spinner className="w-7 h-7" />
    </div>
  );
}

/**
 * Dispatches to the active tab's screen. Pass-through for all screen props.
 */
export default function ScreenRouter({ activeTab, workoutProps, maxesProps, progressProps, buddiesProps }) {
  switch (activeTab) {
    case 'workout':
      return <WorkoutScreen {...workoutProps} />;
    case 'maxes':
      return <Suspense fallback={<ScreenFallback />}><MaxesScreen {...maxesProps} /></Suspense>;
    case 'progress':
      return <Suspense fallback={<ScreenFallback />}><ProgressScreen {...progressProps} /></Suspense>;
    case 'buddies':
      return <Suspense fallback={<ScreenFallback />}><BuddiesScreen {...buddiesProps} /></Suspense>;
    default:
      return null;
  }
}
