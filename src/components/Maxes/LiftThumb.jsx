import ExerciseFigure from '../Exercise/ExerciseFigure';
import { canCropFigure } from '../../lib/liftBoard';

/** The lift's figure on its stage. An empty stage keeps names aligned when this lift has no figure. */
export default function LiftThumb({ lift, body }) {
  return (
    <span aria-hidden="true" className="w-18 h-18 shrink-0 overflow-hidden rounded-thumb bg-raise">
      <ExerciseFigure name={lift} body={body} className={`w-full h-full ${canCropFigure(lift) ? 'scale-115 origin-bottom' : ''}`} />
    </span>
  );
}
