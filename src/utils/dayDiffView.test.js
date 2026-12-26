import { describe, it, expect } from 'vitest';
import { markChangedRows } from './dayDiffView';

describe('markChangedRows', () => {
  it('marks a kept lift whose sets changed, on both sides, and leaves the rest', () => {
    const out = markChangedRows({
      before: [{ name: 'Squat', detail: '4 x 5', status: 'same' }, { name: 'Row', detail: '3 x 8', status: 'same' }, { name: 'Curl', status: 'removed' }],
      after: [{ name: 'squat', detail: '3 x 5', status: 'same' }, { name: 'Row', detail: '3 x 8', status: 'same' }],
    });
    expect(out.before.map((r) => r.status)).toEqual(['changed', 'same', 'removed']);
    expect(out.after.map((r) => r.status)).toEqual(['changed', 'same']);
  });
});
