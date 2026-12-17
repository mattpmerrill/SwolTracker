import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

import { useSimpleOnboarding } from './useSimpleOnboarding';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// Fill the four screens the way a person does, then press the last button.
function fillForm(view) {
  const a = () => view.result.current;
  a().setDisplayName('Zelda');
  a().setGender('female');
  a().handleNext();
  a().toggleGoal('strength');
  a().toggleDay('Monday');
  a().setWorkoutDuration('45 min');
  a().handleNext();
  a().setWorkoutLocation('gym');
  a().toggleEquipment('Barbell');
  a().handleNext();
}

function mount({ onSaveProfile, onComplete = vi.fn() }) {
  return { view: renderHook(() => useSimpleOnboarding({ user: { name: 'Zelda' }, onComplete, onSaveProfile })), onComplete };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('useSimpleOnboarding: the form ends by saving, not by generating', () => {
  it('has four screens and no generating screen', () => {
    const { view } = mount({ onSaveProfile: vi.fn() });
    expect(view.result.current.totalScreens).toBe(3);
    fillForm(view);
    expect(view.result.current.screen).toBe('dates');
  });

  it('saves every answer once and then hands over', async () => {
    const onSaveProfile = vi.fn().mockResolvedValue({ ok: true });
    const { view, onComplete } = mount({ onSaveProfile });
    fillForm(view);
    view.result.current.handleNext();
    await flush();
    expect(onSaveProfile).toHaveBeenCalledTimes(1);
    expect(onSaveProfile.mock.calls[0][0]).toMatchObject({
      displayName: 'Zelda', gender: 'female', fitnessGoals: ['strength'], workoutDays: ['Monday'],
      workoutDuration: '45 min', workoutLocation: 'gym', equipment: ['Barbell'],
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(view.result.current.saveError).toBeNull();
  });

  it('a failed save keeps the person on the form, with their answers and a clear message', async () => {
    const onSaveProfile = vi.fn().mockResolvedValue({ ok: false, message: 'We could not save your answers.' });
    const { view, onComplete } = mount({ onSaveProfile });
    fillForm(view);
    view.result.current.handleNext();
    await flush();
    expect(onComplete).not.toHaveBeenCalled();
    expect(view.result.current.screen).toBe('dates');
    expect(view.result.current.saveError).toBe('We could not save your answers.');
    expect(view.result.current.saving).toBe(false);
    expect(view.result.current.displayName).toBe('Zelda');
    expect(view.result.current.fitnessGoals).toEqual(['strength']);
    expect(view.result.current.equipment).toEqual(['Barbell']);
  });

  it('trying again after a failure saves the same answers and then hands over', async () => {
    const onSaveProfile = vi.fn()
      .mockResolvedValueOnce({ ok: false, message: 'We could not save your answers.' })
      .mockResolvedValueOnce({ ok: true });
    const { view, onComplete } = mount({ onSaveProfile });
    fillForm(view);
    view.result.current.handleNext();
    await flush();
    view.result.current.handleNext();
    await flush();
    expect(onSaveProfile).toHaveBeenCalledTimes(2);
    expect(onSaveProfile.mock.calls[1][0]).toEqual(onSaveProfile.mock.calls[0][0]);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(view.result.current.saveError).toBeNull();
  });

  it('a save that throws is a failure with a message, not a crash', async () => {
    const { view, onComplete } = mount({ onSaveProfile: vi.fn().mockRejectedValue(new Error('boom')) });
    fillForm(view);
    view.result.current.handleNext();
    await flush();
    expect(onComplete).not.toHaveBeenCalled();
    expect(view.result.current.saveError).toMatch(/could not save/i);
    expect(view.result.current.saving).toBe(false);
  });

  it('presses while a save is running do nothing', async () => {
    let finish;
    const onSaveProfile = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const { view } = mount({ onSaveProfile });
    fillForm(view);
    view.result.current.handleNext();
    view.result.current.handleNext();
    expect(onSaveProfile).toHaveBeenCalledTimes(1);
    expect(view.result.current.saving).toBe(true);
    finish({ ok: true });
    await flush();
  });

  it('the way back is open on the last screen, also after a failure', async () => {
    const { view } = mount({ onSaveProfile: vi.fn().mockResolvedValue({ ok: false, message: 'x' }) });
    fillForm(view);
    view.result.current.handleNext();
    await flush();
    view.result.current.handleBack();
    expect(view.result.current.screen).toBe('equipment');
  });
});
