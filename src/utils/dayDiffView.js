// A lift that stays in a day but with other sets, reps or load is a change too, and must be marked
// as one: the name-level diff calls it "same".

const byName = (rows) => new Map(rows.map((row) => [row.name.toLowerCase(), row.detail ?? '']));

export function markChangedRows(diff) {
  const before = byName(diff.before);
  const after = byName(diff.after);
  const mark = (row, other) => (row.status === 'same' && (row.detail ?? '') !== other.get(row.name.toLowerCase())
    ? { ...row, status: 'changed' }
    : row);
  return {
    before: diff.before.map((row) => mark(row, after)),
    after: diff.after.map((row) => mark(row, before)),
  };
}
