import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pause, Play, X } from 'lucide-react';
import IconButton from '../ui/IconButton';
import Button from '../ui/Button';
import { FOCUS_RING } from '../ui/styles';
import { MOTION_BASE, MOTION_VERSION, findMotion, stillUrl } from '../../lib/exerciseMotion';
import { ErrorSeverity } from '../../lib/errorService';
import { db } from '../../lib/supabase';
import { reportFailure } from '../lazyLoad';
import {
  SPEEDS,
  formChoices,
  formCue,
  initialStatus,
  muscleRows,
  offeredMistakes,
  stageMessage,
  startsPlaying,
  toggleMuscle,
  toggleSpeed,
} from './demoSheetState';
import { Library } from './player/asset';
import { loadManifest } from './player/manifest';
import { createViewer } from './player/viewer';
import { figureCaption } from './shownAs';
import { useDialog } from './useDialog';

// Rigs and equipment are shared by many movements, so they are kept between openings.
const library = new Library(MOTION_BASE, MOTION_VERSION);

/** The form demo for one exercise. Load through LazyExerciseDemoSheet: this is where three.js comes in. */
export default function ExerciseDemoSheet({ name, body = 'male', onClose }) {
  const titleId = useId();
  const dialogRef = useDialog(onClose);
  const id = findMotion(name)?.id ?? null;
  const [reducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [status, setStatus] = useState(() => initialStatus(id, window));
  const [entry, setEntry] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState(() => startsPlaying(reducedMotion));
  const [speed, setSpeed] = useState(SPEEDS.full);
  const [mistakeId, setMistakeId] = useState(null);
  const [muscle, setMuscle] = useState(0);
  const [stillFailed, setStillFailed] = useState(false);
  const stageRef = useRef(null);
  const scrubRef = useRef(null);
  const viewerRef = useRef(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  // A layout effect so that disposal runs while the canvas is still in the page: three's orbit
  // controls find the document through it, and otherwise leave a listener (and the sheet) behind.
  useLayoutEffect(() => {
    if (!id) return undefined;
    const abort = new AbortController();
    // A fresh canvas each time: a lost or disposed WebGL context cannot be used again.
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 h-full w-full touch-none cursor-grab opacity-0';
    canvas.setAttribute('aria-hidden', 'true');
    stageRef.current.prepend(canvas);
    setStatus('loading');
    setMistakeId(null);
    setMuscle(0);

    const fail = (state, error) => {
      if (abort.signal.aborted) return;
      reportFailure(error, {
        db,
        component: 'ExerciseDemoSheet',
        operation: 'exerciseDemo',
        message: `Form demo ${state}`,
        severity: ErrorSeverity.WARNING,
        context: { movement: id },
      });
      canvas.classList.add('opacity-0');
      setStatus(state);
    };

    // The words and bars do not need 3D, so they show even where the figure cannot.
    const manifest = loadManifest().then((all) => {
      const listed = all.exercises[id];
      if (!listed) throw new Error(`No manifest entry for ${id}`);
      const found = { ...listed, mistakes: offeredMistakes(id, listed.mistakes) };
      if (!abort.signal.aborted) setEntry(found);
      return found;
    });

    let viewer = null;
    try {
      if (initialStatus(id, window) === 'unsupported') throw new Error('No DecompressionStream');
      viewer = createViewer(canvas, {
        reducedMotion,
        onFrame: (fraction) => {
          if (scrubRef.current) scrubRef.current.value = String(Math.round(fraction * 1000));
        },
        onLost: () => fail('failed', new Error('WebGL context lost')),
      });
    } catch (error) {
      fail('unsupported', error);
      manifest.catch((manifestError) => fail('unsupported', manifestError));
    }

    if (viewer) {
      viewerRef.current = viewer;
      manifest
        .then((found) =>
          viewer.load({
            library,
            id,
            sex: body === 'female' ? 'female' : 'male',
            muscles: found.muscles,
            direction: found.view,
            signal: abort.signal,
          }),
        )
        .then((loaded) => {
          if (!loaded || abort.signal.aborted) return;
          viewer.setPlaying(playingRef.current);
          canvas.classList.remove('opacity-0');
          setStatus('ready');
        })
        .catch((error) => fail('failed', error));
    }

    return () => {
      abort.abort();
      viewerRef.current = null;
      viewer?.dispose();
      canvas.remove();
    };
  }, [id, body, attempt, reducedMotion]);

  useEffect(() => viewerRef.current?.setPlaying(playing), [playing]);
  useEffect(() => viewerRef.current?.setSpeed(speed), [speed, status]);

  const chooseForm = useCallback(
    (next) => {
      setMistakeId(next);
      setMuscle(0);
      viewerRef.current?.select(0);
      viewerRef.current?.compare(entry?.mistakes.find((m) => m.id === next) ?? null);
    },
    [entry],
  );
  const chooseMuscle = (number) => {
    if (mistakeId) chooseForm(null);
    const next = toggleMuscle(muscle, number);
    setMuscle(next);
    viewerRef.current?.select(next);
  };

  const ready = status === 'ready';
  const message = stageMessage(status);
  const mistake = entry?.mistakes.find((m) => m.id === mistakeId) ?? null;
  // From the bundle, as on the card: an older manifest served offline may still use an older name.
  const version = figureCaption(name);

  return createPortal(
    <div className="fixed inset-0 z-50 flex lg:items-center lg:justify-center lg:bg-ground/90 lg:p-6">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="exercise-demo"
        className="relative flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-ground text-chalk outline-none lg:grid lg:h-[min(720px,100%)] lg:max-w-[1040px] lg:grid-cols-[minmax(0,1fr)_400px] lg:overflow-hidden lg:rounded-sheet lg:border lg:border-line"
      >
        <IconButton label="Close form demo" onClick={onClose} className="absolute! right-2 top-[calc(0.5rem+env(safe-area-inset-top,0px))] z-10">
          <X aria-hidden="true" size={24} />
        </IconButton>

        <div className="flex h-[47dvh] min-h-72 shrink-0 flex-col bg-raise safe-pad-top lg:h-full lg:min-h-0">
          <div ref={stageRef} className="relative min-h-0 flex-1">
            {!ready && id && !stillFailed && (
              <img
                src={stillUrl(id, body)}
                alt=""
                onError={() => setStillFailed(true)}
                className="absolute inset-0 h-full w-full object-contain"
              />
            )}
            {status === 'loading' && (
              <p role="status" className="absolute inset-x-0 bottom-1 text-center text-sm text-ash">
                Loading 3D
              </p>
            )}
            {message && (
              <div role="alert" className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 bg-raise px-5 py-3 text-center">
                <p className="text-sm text-ash">{message.text}</p>
                {message.retry && <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
              </div>
            )}
          </div>
          {ready && (
            <div className="flex shrink-0 items-center gap-2 px-3 pb-2">
              <IconButton label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)} className="text-chalk">
                {playing ? <Pause aria-hidden="true" size={22} /> : <Play aria-hidden="true" size={22} />}
              </IconButton>
              <input
                ref={scrubRef}
                type="range"
                min="0"
                max="1000"
                defaultValue="0"
                aria-label="Position in the movement"
                onChange={(event) => {
                  setPlaying(false);
                  viewerRef.current?.seek(Number(event.target.value) / 1000);
                }}
                className={`h-11 min-w-0 flex-1 accent-chalk ${FOCUS_RING}`}
              />
              <button
                type="button"
                aria-label="Half speed"
                aria-pressed={speed === SPEEDS.half}
                onClick={() => setSpeed(toggleSpeed)}
                className={`h-11 min-w-11 rounded-control px-2 text-base font-semibold type-figure ${speed === SPEEDS.half ? 'bg-chalk text-ground' : 'text-ash hover:text-chalk'} ${FOCUS_RING}`}
              >
                ½×
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4 px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-4 lg:min-h-0 lg:overflow-y-auto lg:pt-16">
          <div>
            <h2 id={titleId} className="type-title text-[2rem]">
              {name}
            </h2>
            {version && <p className="mt-1 text-sm text-ash">{version}</p>}
          </div>
          {entry && ready && (
            <>
              {entry.mistakes.length > 0 && (
                <div role="group" aria-label="Form to show" className="flex flex-wrap gap-2">
                  {formChoices(entry.mistakes).map((choice) => (
                    <button
                      key={choice.id ?? 'good'}
                      type="button"
                      aria-pressed={mistakeId === choice.id}
                      onClick={() => chooseForm(choice.id)}
                      className={`min-h-11 rounded-full border px-4 text-sm ${mistakeId === choice.id ? 'border-chalk bg-chalk font-semibold text-ground' : 'border-line text-chalk hover:bg-raise-2'} ${FOCUS_RING}`}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              )}
              <p aria-live="polite" className="text-sm text-ash text-pretty">
                {formCue(mistake)}
              </p>
            </>
          )}
          {entry && (
            <ul aria-label="Muscles worked">
              {muscleRows(entry.muscles).map((row) => (
                <li key={row.name}>
                  <button
                    type="button"
                    disabled={!ready}
                    aria-pressed={muscle === row.number}
                    aria-label={`${row.name}, ${row.main ? 'main muscle' : 'helping muscle'}`}
                    onClick={() => chooseMuscle(row.number)}
                    className={`-mx-2 grid min-h-11 w-[calc(100%+1rem)] grid-cols-[7rem_1fr] items-center gap-3 rounded-control px-2 text-left text-base ${muscle && muscle !== row.number ? 'text-ash' : 'text-chalk'} ${muscle === row.number ? 'bg-raise-2 font-semibold' : ''} ${FOCUS_RING}`}
                  >
                    <span>{row.name}</span>
                    <span
                      aria-hidden="true"
                      className={`h-1.5 rounded-sm bg-ember ${row.main ? '' : 'opacity-50'}`}
                      style={{ width: `${row.width}%` }}
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {entry && <p className="text-sm text-ash">An illustration, not medical advice.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
