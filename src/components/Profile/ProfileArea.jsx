import { useState, useRef } from 'react';
import { ArrowLeft, ChevronRight, X } from 'lucide-react';
import AvatarDisplay from './AvatarDisplay';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import Sheet from '../ui/Sheet';
import { FIELD, FOCUS_RING } from '../ui/styles';
import { parseCalendarDate } from '../../utils/date';
import { AVATAR_CHOICES, DEFAULT_AVATAR, avatarView } from '../../utils/avatar';

const FITNESS_GOALS = [
  { id: 'strength', label: 'Strength' },
  { id: 'cardio', label: 'Cardio' },
  { id: 'fat_burn', label: 'Fat burn' },
  { id: 'weight_loss', label: 'Weight loss' },
  { id: 'flexibility', label: 'Flexibility' },
];

const DAYS_OF_WEEK = [
  { id: 'Monday', label: 'Mon' },
  { id: 'Tuesday', label: 'Tue' },
  { id: 'Wednesday', label: 'Wed' },
  { id: 'Thursday', label: 'Thu' },
  { id: 'Friday', label: 'Fri' },
  { id: 'Saturday', label: 'Sat' },
  { id: 'Sunday', label: 'Sun' },
];

const DURATIONS = ['15 min', '30 min', '45 min', '1 hour', '1+ hour'];

const GENDERS = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
];

const LOCATIONS = [
  { id: 'home', label: 'Home' },
  { id: 'gym', label: 'Gym' },
];

const LONG_DATE = { month: 'long', day: 'numeric', year: 'numeric' };

const ProfileArea = ({
  user,
  authUser,
  onClose,
  onUpdateProfile,
  onLogout,
  onUploadAvatar,
  equipment = [],
  programStartDate,
  programStatus,
}) => {
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [editingField, setEditingField] = useState(null);
  const [editValue, setEditValue] = useState('');
  const fileInputRef = useRef(null);

  const handleAvatarUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !onUploadAvatar) return;

    setUploading(true);
    try {
      await onUploadAvatar(file);
      setShowAvatarPicker(false);
    } catch (error) {
      console.error('Error uploading avatar:', error);
    } finally {
      setUploading(false);
    }
  };

  const handleEmojiSelect = async (emoji) => {
    await onUpdateProfile({ avatar: emoji, avatar_url: null });
    setShowAvatarPicker(false);
  };

  const startEditing = (field, value) => {
    setEditingField(field);
    setEditValue(value?.toString() || '');
  };

  const saveField = async (field) => {
    if (editValue === '') {
      setEditingField(null);
      return;
    }

    let value = editValue;
    if (field === 'age' || field === 'weight_lbs') {
      value = parseFloat(editValue);
      if (isNaN(value)) {
        setEditingField(null);
        return;
      }
    }

    await onUpdateProfile({ [field]: value });
    setEditingField(null);
  };

  const toggleGoal = async (goalId) => {
    const currentGoals = user?.fitness_goals || [];
    const newGoals = currentGoals.includes(goalId)
      ? currentGoals.filter(g => g !== goalId)
      : [...currentGoals, goalId];
    await onUpdateProfile({ fitness_goals: newGoals });
  };

  const toggleDay = async (dayId) => {
    const currentDays = user?.workout_days || [];
    const newDays = currentDays.includes(dayId)
      ? currentDays.filter(d => d !== dayId)
      : [...currentDays, dayId];
    await onUpdateProfile({ workout_days: newDays });
  };

  const view = avatarView(user);
  const startDate = programStartDate ? parseCalendarDate(programStartDate) : null;
  const inProgram = programStatus.kind === 'in_program';
  const daysSelected = user?.workout_days?.length || 0;

  // A row is either the value (tap anywhere on it to edit) or the form that edits it.
  const editableRow = ({ field, label, type = 'text', value, display }) => (
    editingField === field ? (
      <form
        className="py-3"
        onSubmit={(e) => { e.preventDefault(); saveField(field); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setEditingField(null); }}
      >
        <label htmlFor={`profile-${field}`} className="block text-sm text-ash mb-1">{label}</label>
        <div className="flex gap-2">
          <input
            id={`profile-${field}`}
            type={type}
            inputMode={type === 'number' ? 'decimal' : undefined}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            className={`${FIELD} flex-1 min-w-0`}
            autoFocus
          />
          <Button type="submit">Save</Button>
          <IconButton label="Cancel" className="self-center" onClick={() => setEditingField(null)}>
            <X aria-hidden="true" className="w-5 h-5" />
          </IconButton>
        </div>
      </form>
    ) : (
      <button
        type="button"
        onClick={() => startEditing(field, value)}
        className={`w-full min-h-14 py-2 flex items-center gap-4 text-left ${FOCUS_RING}`}
      >
        <span className="text-ash shrink-0">{label}</span>
        <span className="ml-auto min-w-0 truncate font-medium">{display}</span>
        <ChevronRight aria-hidden="true" className="w-4 h-4 shrink-0 text-ash" />
        <span className="sr-only">Edit</span>
      </button>
    )
  );

  return (
    <div role="dialog" aria-modal="true" aria-label="Profile" className="fixed inset-0 z-50 bg-ground flex flex-col text-chalk safe-pad-top">
      <div className="h-14 shrink-0 w-full max-w-xl mx-auto flex items-center gap-2 px-2">
        <IconButton label="Back" onClick={onClose}>
          <ArrowLeft aria-hidden="true" className="w-5 h-5" />
        </IconButton>
        <h1 className="type-title text-xl">Profile</h1>
      </div>

      <div className="flex-1 overflow-auto">
        <div className="w-full max-w-xl mx-auto px-5 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] divide-y divide-line">
          <section className="pb-4">
            <button
              type="button"
              onClick={() => setShowAvatarPicker(true)}
              className={`w-full py-3 flex items-center gap-4 text-left rounded-control ${FOCUS_RING}`}
            >
              <AvatarDisplay user={user} size="lg" />
              <span className="font-medium">Change photo</span>
              <ChevronRight aria-hidden="true" className="w-4 h-4 ml-auto text-ash" />
            </button>
          </section>

          <section className="py-3 divide-y divide-line">
            {editableRow({
              field: 'display_name',
              label: 'Name',
              value: user?.display_name || user?.name,
              display: user?.display_name || user?.name || 'Not set',
            })}
            <div className="min-h-14 py-2 flex items-center gap-4">
              <span className="text-ash shrink-0">Email</span>
              <span className="ml-auto min-w-0 break-all text-right">{authUser?.email || user?.email || 'Not available'}</span>
            </div>
            {editableRow({ field: 'age', label: 'Age', type: 'number', value: user?.age, display: user?.age || 'Not set' })}
            {editableRow({
              field: 'weight_lbs',
              label: 'Weight',
              type: 'number',
              value: user?.weight_lbs,
              display: user?.weight_lbs ? `${user.weight_lbs} lbs` : 'Not set',
            })}
            <Choices label="Gender">
              {GENDERS.map(g => (
                <Choice key={g.id} selected={user?.gender === g.id} onClick={() => onUpdateProfile({ gender: g.id })}>
                  {g.label}
                </Choice>
              ))}
            </Choices>
          </section>

          <section className="py-5">
            <h2 className="text-lg font-semibold">Training</h2>
            <Choices label="Goals">
              {FITNESS_GOALS.map(goal => (
                <Choice key={goal.id} selected={Boolean(user?.fitness_goals?.includes(goal.id))} onClick={() => toggleGoal(goal.id)}>
                  {goal.label}
                </Choice>
              ))}
            </Choices>
            <fieldset className="py-3">
              <legend className="text-sm text-ash mb-2">Workout days · {daysSelected} selected</legend>
              <div className="grid grid-cols-7 gap-1">
                {DAYS_OF_WEEK.map(day => {
                  const isSelected = Boolean(user?.workout_days?.includes(day.id));
                  return (
                    <button
                      key={day.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => toggleDay(day.id)}
                      className={`h-11 rounded-control text-sm transition-colors ${FOCUS_RING} ${
                        isSelected ? 'bg-chalk text-ground font-bold' : 'text-ash hover:bg-raise-2'
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <Choices label="Session length">
              {DURATIONS.map(dur => (
                <Choice key={dur} selected={user?.workout_duration === dur} onClick={() => onUpdateProfile({ workout_duration: dur })}>
                  {dur}
                </Choice>
              ))}
            </Choices>
            <Choices label="Where you train">
              {LOCATIONS.map(place => (
                <Choice key={place.id} selected={user?.workout_location === place.id} onClick={() => onUpdateProfile({ workout_location: place.id })}>
                  {place.label}
                </Choice>
              ))}
            </Choices>
            {equipment.length > 0 && (
              <div className="pt-3">
                <p className="text-sm text-ash">Equipment (manage in Settings)</p>
                <p className="mt-1">{equipment.join(', ')}</p>
              </div>
            )}
          </section>

          <section className="py-5">
            <h2 className="text-lg font-semibold mb-3">Program</h2>
            {/* Where the lifter is in their program; the running week number is deliberately not shown. */}
            {inProgram ? (
              <>
                <p className="font-semibold">{programStatus.programName}</p>
                <p className="text-sm type-figure">
                  {[programStatus.headline, programStatus.programRange].filter(Boolean).join(' \u00b7 ')}
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold">{programStatus.weekLabel || programStatus.headline}</p>
                {programStatus.kind === 'finished' && <p className="text-sm text-ash">{programStatus.subline}</p>}
                {programStatus.kind === 'none' && <p className="text-sm text-ash">No program</p>}
              </>
            )}
            <p className="mt-3 text-sm text-ash">
              Started {startDate ? startDate.toLocaleDateString('en-US', { weekday: 'long', ...LONG_DATE }) : 'on a date not set'}.
              {' '}The start date is set when you join and cannot be changed.
            </p>
            {user?.created_at && (
              <p className="mt-1 text-sm text-ash">
                Member since {new Date(user.created_at).toLocaleDateString('en-US', LONG_DATE)}.
              </p>
            )}
          </section>

          <div className="pt-4">
            <Button variant="danger" className="w-full" onClick={onLogout}>Sign out</Button>
          </div>
        </div>
      </div>

      {/* Avatar Picker Modal */}
      {showAvatarPicker && (
        <Sheet title="Your photo" closeLabel="Close photo choices" onClose={() => setShowAvatarPicker(false)}>
          <div className="pt-5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/jpg"
              onChange={handleAvatarUpload}
              className="hidden"
            />
            <Button className="w-full" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              {uploading ? 'Uploading…' : 'Upload photo'}
            </Button>

            <p className="mt-5 mb-2 text-sm text-ash">Or pick an emoji</p>
            <div className="grid grid-cols-5 gap-2">
              {AVATAR_CHOICES.map(emoji => {
                const isSelected = view.kind === 'emoji' && view.text === emoji;
                return (
                  <button
                    key={emoji}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleEmojiSelect(emoji)}
                    className={`h-14 rounded-control text-3xl flex items-center justify-center transition-colors ${FOCUS_RING} ${
                      isSelected ? 'bg-raise-2 ring-2 ring-chalk' : 'hover:bg-raise-2'
                    }`}
                  >
                    {emoji}
                  </button>
                );
              })}
            </div>

            {view.kind !== 'initials' && (
              <Button variant="quiet" className="w-full mt-4" onClick={() => handleEmojiSelect(DEFAULT_AVATAR)}>
                {view.kind === 'photo' ? 'Remove photo' : 'Use my initials'}
              </Button>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
};

function Choices({ label, children }) {
  return (
    <fieldset className="py-3">
      <legend className="float-left w-full text-sm text-ash mb-2">{label}</legend>
      <div className="clear-left flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

/** Selected is a chalk fill, as everywhere else: ember is kept for work. */
function Choice({ selected, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`min-h-11 px-4 rounded-full border text-sm transition-colors ${FOCUS_RING} ${
        selected ? 'bg-chalk text-ground border-chalk font-semibold' : 'border-line text-chalk hover:bg-raise-2'
      }`}
    >
      {children}
    </button>
  );
}

export default ProfileArea;
