import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Check, Minus, Plus, X } from 'lucide-react';
import { isRepsAdjusted, parseRepsDraft, toActualRepsValue } from '../../utils/workout';
import { bodyweightRowHint } from '../../utils/bodyweight';
import { showsPercent } from '../../utils/exerciseView';
import IconButton from '../ui/IconButton';
import { FOCUS_RING } from '../ui/styles';

const STEP_LBS = 5;
const STEP_REPS = 1;

const QUIET_ACTION = `relative text-sm font-semibold text-chalk underline underline-offset-4 rounded before:absolute before:-inset-x-2 before:-inset-y-3 ${FOCUS_RING}`;
const STEPPER = 'border border-edge';
const INPUT = `h-11 bg-ground border border-edge rounded-control px-1 type-figure text-[25px] font-bold text-center text-chalk selection:bg-edge selection:text-chalk ${FOCUS_RING}`;

/** The focused field of an open weight or reps editor, in any card. */
function focusedEditorField() {
  const focused = globalThis.document?.activeElement;
  return focused?.closest?.('[data-set-editor]') ? focused : null;
}

// Without this a press on a row blurs the open editor first: it closes, the rows move up, and the press
// lands on nothing.
function holdEditorFocus(e) {
  if (focusedEditorField()) e.preventDefault();
}

/** How far a value is from what was prescribed: down is amber, up is chalk. */
function Delta({ from, to, unit = '' }) {
  const down = to < from;
  return (
    <span className={`text-[13px] font-semibold type-figure ${down ? 'text-warn' : 'text-chalk'}`}>
      {down ? '↓' : '↑'} {Math.abs(to - from)}{unit}
    </span>
  );
}

/**
 * One set in the ledger: number, weight, reps and a round check.
 * `isActive` is the exercise's next unlogged set; `isNext` is the session's (the ember ring).
 * `isOpenSet` marks the row the screen scrolls to during a rest. `quiet` (a skipped day) takes the
 * weight off the row; it still logs on a tap.
 *
 * Interaction surfaces:
 *  - Tap the weight text → inline weight editor (stepper + input + reset).
 *  - Tap the reps text → inline reps editor (stepper + input + reset).
 *  - Tap anywhere else → logs the set (at current displayed weight/reps).
 * Bodyweight rows show last session / effort / rest in the weight column so the
 * whole row stays a log tap, plus a quiet "+ weight" that opens the same weight
 * editor (the name rule only picks the default look; any row can record a weight).
 * Edit mode blocks the log tap so the two never collide.
 */
export default function SetRow({
  setIndex,
  percentage,
  weightField,
  prescribedWeight,
  weightOverride,
  reps,
  repsOverride,
  isLogged,
  isWorkoutComplete,
  onLogSet,
  onAddMax,
  onWeightChange,
  onRepsChange,
  lastAvgReps = null,
  isActive = false,
  isNext = false,
  isOpenSet = false,
  quiet = false,
}) {
  const isDisabled = isWorkoutComplete;
  const hasPrescribedWeight = prescribedWeight != null;
  const hasLoggedWeight = weightOverride != null;
  const hasWeight = weightField.kind === 'weight';
  const isBlankWeight = weightField.kind === 'blank';
  const displayedWeight = weightOverride ?? prescribedWeight;
  const isAdjusted = hasPrescribedWeight && weightOverride != null && weightOverride !== prescribedWeight;
  const repsAdjusted = isRepsAdjusted(reps, repsOverride);
  const prescribedRepsNumeric = toActualRepsValue(reps);
  const bodyweightHint = weightField.kind === 'none'
    ? bodyweightRowHint({ reps, isLogged, lastAvgReps })
    : '';

  const [editingField, setEditingField] = useState(null); // 'weight' | 'reps' | null
  const [draft, setDraft] = useState(displayedWeight ?? '');
  const [repsDraft, setRepsDraft] = useState(parseRepsDraft(reps, repsOverride));
  const inputRef = useRef(null);

  useEffect(() => {
    if (editingField && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingField]);

  // If the set gets logged or the workout is completed while editing, close the editor.
  useEffect(() => {
    if (editingField && (isLogged || isWorkoutComplete)) setEditingField(null);
  }, [isLogged, isWorkoutComplete, editingField]);

  function openWeightEditor(e) {
    e.stopPropagation();
    if (isDisabled || isLogged || !onWeightChange) return;
    setDraft(displayedWeight ?? '');
    setEditingField('weight');
  }

  function openRepsEditor(e) {
    e.stopPropagation();
    if (isDisabled || isLogged || !onRepsChange) return;
    setRepsDraft(parseRepsDraft(reps, repsOverride));
    setEditingField('reps');
  }

  function commitWeightDraft() {
    const parsed = Number(draft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setEditingField(null);
      return;
    }
    if (hasPrescribedWeight && parsed === prescribedWeight) {
      onWeightChange?.(null);
    } else {
      onWeightChange?.(parsed);
    }
    setEditingField(null);
  }

  function commitRepsDraft() {
    const parsed = Number(repsDraft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setEditingField(null);
      return;
    }
    const next = Math.trunc(parsed);
    if (prescribedRepsNumeric != null && next === prescribedRepsNumeric) {
      onRepsChange?.(null);
    } else {
      onRepsChange?.(next);
    }
    setEditingField(null);
  }

  function cancelEdit(e) {
    e?.stopPropagation();
    e?.preventDefault();
    setEditingField(null);
  }

  function bumpWeight(delta, e) {
    e.stopPropagation();
    const next = Math.max(0, Number(draft || 0) + delta);
    setDraft(next);
    if (hasPrescribedWeight && next === prescribedWeight) {
      onWeightChange?.(null);
    } else {
      onWeightChange?.(next);
    }
  }

  function bumpReps(delta, e) {
    e.stopPropagation();
    const next = Math.max(0, Number(repsDraft || 0) + delta);
    setRepsDraft(next);
    if (prescribedRepsNumeric != null && next === prescribedRepsNumeric) {
      onRepsChange?.(null);
    } else if (next <= 0) {
      onRepsChange?.(null);
    } else {
      onRepsChange?.(next);
    }
  }

  function resetToPrescribed(e) {
    e.stopPropagation();
    e.preventDefault();
    onWeightChange?.(null);
    setEditingField(null);
  }

  function resetRepsToPrescribed(e) {
    e.stopPropagation();
    e.preventDefault();
    onRepsChange?.(null);
    setEditingField(null);
  }

  // Save what is being typed, then log: the pressed set takes the new weight if it cascades to it.
  function pressLog(e) {
    const field = focusedEditorField();
    if (field) flushSync(() => field.blur());
    // A keyboard click (detail 0) has no place on screen.
    const keyboard = e.detail === 0;
    onLogSet({ at: e.timeStamp, keyboard, x: keyboard ? null : e.clientX, y: keyboard ? null : e.clientY });
  }

  const rowClickable = !isDisabled && !editingField;
  const canEditWeight = !isDisabled && !isLogged && Boolean(onWeightChange);
  const canEditReps = !isDisabled && !isLogged && Boolean(onRepsChange);
  const dim = isLogged || quiet;
  const tone = dim ? 'text-ash font-medium' : 'text-chalk font-bold';
  const percentText = percentage == null ? '' : `${percentage}% of max`;
  const percentShown = showsPercent({ percentage, isActive, hasWeight });
  const repsText = repsOverride != null ? String(repsOverride) : (reps == null ? '' : String(reps));
  // "× 6" for a count or a range; free text such as "AMRAP" stands alone.
  const isCount = /^\d/.test(repsText);

  if (editingField) {
    const isWeight = editingField === 'weight';
    const value = isWeight ? draft : repsDraft;
    const step = isWeight ? STEP_LBS : STEP_REPS;
    const stepUnit = isWeight ? 'lbs' : 'rep';
    const bump = isWeight ? bumpWeight : bumpReps;
    const commit = isWeight ? commitWeightDraft : commitRepsDraft;
    const canReset = isWeight ? isAdjusted || (!hasPrescribedWeight && hasLoggedWeight) : repsAdjusted;
    const resetLabel = isWeight
      ? (hasPrescribedWeight ? `Reset to ${prescribedWeight}` : 'Clear weight')
      : (prescribedRepsNumeric != null ? `Reset to ${prescribedRepsNumeric}` : 'Clear reps');
    return (
      <div data-set-row data-set-editor className="-mx-5 pl-5 pr-2.5 min-h-[60px] py-2 border-b border-line" onClick={(e) => e.stopPropagation()}
        // A press on a stepper must not blur the input: the blur commits and closes the editor first.
        onMouseDown={(e) => { if (e.target.closest('button')) e.preventDefault(); }}
      >
        <div className="flex items-center gap-1.5">
          <span className="w-[20px] shrink-0 text-sm text-ash type-figure">{setIndex + 1}</span>
          <IconButton label={`Decrease by ${step} ${stepUnit}`} onClick={(e) => bump(-step, e)} className={STEPPER}>
            <Minus aria-hidden="true" className="w-5 h-5" />
          </IconButton>
          <input
            ref={inputRef}
            type="number"
            inputMode="numeric"
            aria-label={isWeight ? `Weight in lbs, set ${setIndex + 1}` : `Reps, set ${setIndex + 1}`}
            value={value}
            onChange={(e) => (isWeight ? setDraft(e.target.value) : setRepsDraft(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); commit(); }
              if (e.key === 'Escape') { e.preventDefault(); cancelEdit(e); }
            }}
            onBlur={commit}
            className={`w-24 ${INPUT}`}
          />
          <IconButton label={`Increase by ${step} ${stepUnit}`} onClick={(e) => bump(step, e)} className={STEPPER}>
            <Plus aria-hidden="true" className="w-5 h-5" />
          </IconButton>
          <span className="text-sm text-ash">{isWeight ? 'lb' : 'reps'}</span>
          <IconButton label="Close editor" onClick={cancelEdit} className="ml-auto">
            <X aria-hidden="true" className="w-5 h-5" />
          </IconButton>
        </div>
        {(canReset || (isWeight && percentText)) && (
          <div className="mt-1 pl-[26px] pr-2.5 flex items-center justify-between gap-3 text-sm text-ash">
            <span>{isWeight ? percentText : ''}</span>
            {canReset && (
              <button
                type="button"
                onClick={isWeight ? resetToPrescribed : resetRepsToPrescribed}
                className={`min-h-11 underline underline-offset-4 text-chalk rounded ${FOCUS_RING}`}
              >
                {resetLabel}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-set-row
      data-open-set={isOpenSet || undefined}
      onClick={rowClickable ? pressLog : undefined}
      onMouseDown={holdEditorFocus}
      className={`scroll-mt-(--header-h) -mx-5 pl-5 pr-1 grid grid-cols-[26px_minmax(0,1fr)_auto_60px] items-center min-h-[60px] border-b border-line ${rowClickable ? 'cursor-pointer' : ''}`}
    >
      <span className="text-sm text-ash type-figure">{setIndex + 1}</span>

      <div className="min-w-0 flex items-baseline gap-x-2.5 gap-y-0.5 flex-wrap py-1">
        {(hasWeight || isBlankWeight) ? (
          <>
            <button
              type="button"
              onClick={openWeightEditor}
              disabled={!canEditWeight}
              className={`relative type-figure rounded before:absolute before:-inset-x-2 before:-inset-y-2 ${FOCUS_RING} ${
                hasWeight ? `${quiet ? 'text-[19px]' : 'text-[25px]'} leading-tight ${tone}` : 'text-base text-ash'
              }`}
              title={canEditWeight ? [isBlankWeight ? 'Tap to record the weight you lifted' : 'Tap to adjust weight', percentText].filter(Boolean).join(', ') : percentText || undefined}
            >
              {hasWeight
                ? <>{displayedWeight}<span className="ml-0.5 text-sm font-normal text-ash"> lb</span></>
                : <span className={canEditWeight ? 'underline underline-offset-4 text-chalk' : ''}>{isDisabled || isLogged ? 'No weight' : 'Add weight'}</span>}
            </button>
            {percentText && (percentShown
              ? <span className="text-[13px] text-ash">{percentText}</span>
              : <span className="sr-only">{percentText}</span>)}
            {weightField.showAddMax && !isDisabled && !isLogged && onAddMax && (
              <button type="button" onClick={(e) => { e.stopPropagation(); onAddMax(); }} className={QUIET_ACTION}>
                + Add Max
              </button>
            )}
            {isAdjusted && <Delta from={prescribedWeight} to={weightOverride} unit=" lb" />}
          </>
        ) : (
          <>
            {bodyweightHint ? <span className="min-w-0 truncate text-[15px] text-ash">{bodyweightHint}</span> : null}
            {weightField.canAddWeight && canEditWeight && (
              <button
                type="button"
                onClick={openWeightEditor}
                aria-label={`Add weight to set ${setIndex + 1}`}
                className={QUIET_ACTION}
              >
                + weight
              </button>
            )}
          </>
        )}
      </div>

      <button
        type="button"
        onClick={openRepsEditor}
        disabled={!canEditReps}
        className={`min-h-11 min-w-11 max-w-[9.5rem] justify-self-end flex items-center justify-end gap-1.5 pl-2 pr-1 rounded ${FOCUS_RING}`}
        title={canEditReps ? 'Tap to log actual reps' : undefined}
      >
        {/* Free text such as "AMRAP, two in reserve" wraps to two lines; the clamp stops a polluted string there. */}
        <span className={`min-w-0 line-clamp-2 break-words text-right leading-tight type-figure ${isCount && !quiet ? 'text-[19px]' : 'text-base'} ${dim ? 'text-ash font-medium' : `text-chalk ${repsAdjusted ? 'font-extrabold' : 'font-semibold'}`}`}>
          {isCount && <span className="mr-1 text-[15px] font-normal text-ash">×</span>}
          {repsText}
        </span>
        {repsAdjusted && prescribedRepsNumeric != null && <Delta from={prescribedRepsNumeric} to={repsOverride} />}
      </button>

      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); pressLog(e); }}
        disabled={isDisabled}
        aria-pressed={isLogged}
        aria-label={`Log set ${setIndex + 1}`}
        className={`group h-[60px] w-[60px] flex items-center justify-center rounded ${FOCUS_RING}`}
      >
        <span
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
            isLogged
              ? 'bg-chalk text-ground'
              : isNext ? 'border-[2.5px] border-ember' : `${quiet ? 'border border-dashed' : 'border-[1.75px]'} border-edge group-hover:border-chalk`
          }`}
        >
          {isLogged && <Check aria-hidden="true" className="w-[18px] h-[18px]" strokeWidth={3} />}
        </span>
      </button>
    </div>
  );
}
