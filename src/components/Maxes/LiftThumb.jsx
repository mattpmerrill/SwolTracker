import ExerciseThumb from '../Exercise/ExerciseThumb';
import { canCropFigure } from '../../lib/liftBoard';

/** The lift's thumbnail, the same size with or without a figure so names stay aligned. */
export default function LiftThumb({ lift, body }) {
  return <ExerciseThumb name={lift} body={body} className="w-18 h-18" figureClassName={canCropFigure(lift) ? 'scale-115 origin-bottom' : ''} />;
}
