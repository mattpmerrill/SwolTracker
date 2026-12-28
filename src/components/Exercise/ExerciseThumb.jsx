import BarbellMark from '../ui/BarbellMark';
import ExerciseFigure from './ExerciseFigure';

/**
 * The square picture of an exercise in a list. A name with no figure, or a still that fails to load, gets the
 * muted app mark: a bare tile reads as a broken image. Decorative, because the name is always beside it.
 *   className        size of the tile
 *   figureClassName  extra classes for the picture only
 */
export default function ExerciseThumb({ name, body, className = '', figureClassName = '' }) {
  return (
    <span aria-hidden="true" className={`shrink-0 overflow-hidden rounded-thumb bg-raise ${className}`}>
      <ExerciseFigure
        name={name}
        body={body}
        className={`w-full h-full ${figureClassName}`}
        fallback={(
          <span className="flex w-full h-full items-center justify-center">
            <BarbellMark muted className="w-2/5 h-auto" />
          </span>
        )}
      />
    </span>
  );
}
