import React from 'react';
import { DEFAULT_LIBRARY_RESULT_FIELDS, MAX_LIBRARY_RESULT_FIELDS, type LibraryColumn, type LibraryResultField } from '../domain/library-result-fields';
import { LibraryOptionsPopover } from './LibraryOptionsPopover';

export function LibraryFieldPicker({ value, options, disabled, onChange, triggerRef }: {
  value: readonly LibraryResultField[]; disabled: boolean; onChange(value: readonly LibraryResultField[]): void;
  options: readonly LibraryColumn[];
  triggerRef: React.Ref<HTMLButtonElement>;
}) {
  return <LibraryOptionsPopover className="library-columns-trigger" label="Choose result columns"
    tooltip="Choose which columns appear. You can also right-click any column heading."
    trigger={<span aria-hidden="true">▾</span>} triggerRef={triggerRef}>
      {options.map(({ id, label }) => <label key={id}>
        <input type="checkbox" checked={value.includes(id)} disabled={disabled || id === 'title' || value.length >= MAX_LIBRARY_RESULT_FIELDS && !value.includes(id)}
          onChange={event => onChange(event.target.checked ? [...value, id] : value.filter(field => field !== id))} />
        {label}
      </label>)}
      <button type="button" disabled={disabled} onClick={() => onChange(DEFAULT_LIBRARY_RESULT_FIELDS)}>Restore Defaults</button>
  </LibraryOptionsPopover>;
}
