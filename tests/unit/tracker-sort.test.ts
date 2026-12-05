import { describe, expect, it } from 'vitest';
import { EMPTY_ROLES } from '../../shared/trackerSeed';
import type { TrackerRow } from '../../shared/trackerKpis';
import { sortRows } from '../../shared/trackerSort';
import type { FieldDef } from '../../shared/types';

const field = (key: string, type: FieldDef['type']): FieldDef =>
  ({ key, label: key, type, archived: false }) as FieldDef;
const fields = [field('name', 'text'), field('length', 'number'), field('bdd', 'date')];
const roles = { ...EMPTY_ROLES, title_key: 'name', due_key: 'bdd' };
const row = (id: string, values: TrackerRow['values']): TrackerRow => ({
  id,
  rev: 1,
  values,
  created_at: '',
  updated_at: '',
  deleted_at: '',
  incomplete: [],
});
const rows = [
  row('A', { name: 'Ring road', length: 9, bdd: '2030-03-01' }),
  row('B', { name: 'bypass', length: 152, bdd: null }),
  row('C', { name: 'Expressway 10', length: null, bdd: '2030-01-01' }),
  row('D', { name: 'Expressway 9', length: 65, bdd: '2030-02-01' }),
];
const ids = (by: string, dir: 'asc' | 'desc' = 'asc', order: string[] = []) =>
  sortRows(rows, { by, dir, fields, roles, order }).map((r) => r.id);

describe('sorting a list', () => {
  it('sorts numbers by size, either way, with blanks last both ways', () => {
    expect(ids('length')).toEqual(['A', 'D', 'B', 'C']);
    expect(ids('length', 'desc')).toEqual(['B', 'D', 'A', 'C']);
  });

  it('sorts dates by date and names A to Z, numbers inside names in order', () => {
    expect(ids('bdd')).toEqual(['C', 'D', 'A', 'B']);
    expect(ids('name')).toEqual(['B', 'D', 'C', 'A']);
  });

  it('keeps the owner’s order; rows not arranged yet come after, by date', () => {
    expect(ids('mine', 'asc', ['A', 'B'])).toEqual(['A', 'B', 'C', 'D']);
    expect(ids('usual')).toEqual(['C', 'D', 'A', 'B']);
  });

  it('an unknown column falls back to the usual order', () => {
    expect(ids('gone')).toEqual(ids('usual'));
  });
});

describe('dates from today', () => {
  const today = '2030-02-15';
  const by = (b: string) =>
    sortRows(rows, { by: b, dir: 'asc', fields, roles, order: [], today }).map((r) => r.id);

  it('earliest first starts today: the days ahead first, then the days gone (latest of them first), blanks last', () => {
    // A: 1 Mar (ahead), D: 1 Feb (gone), C: 1 Jan (gone), B: no date.
    expect(by('bdd')).toEqual(['A', 'D', 'C', 'B']);
    expect(by('usual')).toEqual(['A', 'D', 'C', 'B']);
  });

  it('latest first stays the plain latest first', () => {
    expect(
      sortRows(rows, { by: 'bdd', dir: 'desc', fields, roles, order: [], today }).map((r) => r.id),
    ).toEqual(['A', 'D', 'C', 'B']);
  });
});
