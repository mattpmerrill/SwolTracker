import ExerciseFigure from '../Exercise/ExerciseFigure';

/** The lift's figure on its stage. An empty stage keeps names aligned when this lift has no figure. */
export default function LiftThumb({ lift, body }) {
  return (
    <span aria-hidden="true" className="w-15 h-15 shrink-0 overflow-hidden rounded-thumb bg-raise">
      <ExerciseFigure name={lift} body={body} className="w-full h-full" />
    </span>
  );
}
