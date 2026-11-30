import React from 'react';
import { activeLibrarySort, type LibraryColumn, type LibraryResultSort } from '../domain/library-result-fields';

export function LibrarySortOptions({ columns, value }: { columns: readonly LibraryColumn[]; value: LibraryResultSort }) {
  const field = activeLibrarySort(value)?.field;
  const unavailable = field && !columns.some(column => column.id === field);
  return <>
    <option value="import-oldest">Import order</option><option value="import-newest">Newest imported</option>
    {columns.map(({ id, label }) => <optgroup key={id} label={label}>
      <option value={`${id}-asc`}>{label} ↑</option><option value={`${id}-desc`}>{label} ↓</option>
    </optgroup>)}
    {unavailable && <option value={value}>{field.slice(7)} (custom column)</option>}
  </>;
}
