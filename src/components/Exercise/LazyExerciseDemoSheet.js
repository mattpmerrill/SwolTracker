import { lazyWithBoundary } from '../lazyWithBoundary';

/** The form demo sheet, loaded on first use. Same props as ExerciseDemoSheet. */
export default lazyWithBoundary(() => import('./ExerciseDemoSheet'), 'Form demo', { waiting: true });
