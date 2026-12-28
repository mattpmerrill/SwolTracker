import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { stillUrl } from '../../lib/exerciseMotion';
import LiftThumb from '../Maxes/LiftThumb';
import ExerciseThumb from './ExerciseThumb';

// There is no DOM to fire `error` on, so a failed load is set as the state the figure would hold after one.
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal();
  return { ...react, useState: vi.fn(react.useState) };
});

const render = (name) => renderToStaticMarkup(<ExerciseThumb name={name} body="male" className="w-18 h-18" />);
const tile = (html) => html.slice(0, html.indexOf('>') + 1);

describe('ExerciseThumb', () => {
  it('shows the muted mark, hidden from screen readers, for a name with no figure', () => {
    const html = render('Barbell Complex (Squat + Press)');
    expect(html).toContain('<svg');
    expect(html).toContain('fill-edge');
    expect(html).not.toContain('fill-ember');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<button');
    expect(tile(html)).toContain('aria-hidden="true"');
  });

  it('shows only the still while a figure is loading', () => {
    const html = render('Barbell Squat');
    expect(html).toContain('<img');
    expect(html).not.toContain('<svg');
  });

  it('shows the mark when the still fails to load', () => {
    vi.mocked(useState).mockReturnValueOnce([stillUrl('barbell-squat', 'male'), () => {}]);
    const html = render('Barbell Squat');
    expect(html).not.toContain('<img');
    expect(html).toContain('fill-edge');
  });

  it('keeps the same tile with and without a figure, so nothing shifts', () => {
    expect(tile(render('Face Yoga'))).toBe(tile(render('Barbell Squat')));
  });

  it('is what the Maxes and Progress rows use', () => {
    expect(renderToStaticMarkup(<LiftThumb lift="Face Yoga" body="male" />)).toContain('fill-edge');
  });
});
