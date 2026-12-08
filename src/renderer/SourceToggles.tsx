import React, { useState } from 'react';
import type { SourceVisibility } from '../domain/settings';
import { isCatalogOnlySource } from '../domain/source-visibility';

const SOURCE_GROUPS: ReadonlyArray<{
  title: string; items: ReadonlyArray<readonly [keyof SourceVisibility, string]>;
}> = [
  { title: 'Local', items: [['local', 'Filesystem']] },
  { title: 'Community', items: [['karaokenerds', 'Karaoke Nerds']] },
  { title: 'Commercial', items: [['karafun', 'KaraFun'], ['partytyme', 'Party Tyme'], ['sunfly', 'Sunfly'], ['stingray', 'Stingray']] },
  { title: 'Unmanaged', items: [['youtube', 'YouTube']] },
];

export function SearchSourceCheckboxes({ value, disabled, showCatalogOnly = false, onChange }: {
  value: SourceVisibility; disabled?: boolean; showCatalogOnly?: boolean; onChange(id: keyof SourceVisibility, checked: boolean): void;
}) {
  return <div className="source-toggles__list">
    {SOURCE_GROUPS.map(group => <fieldset key={group.title} className="source-toggles__group">
      <legend>{group.title}</legend>
      {group.items.filter(([id]) => showCatalogOnly || !isCatalogOnlySource(id)).map(([id, label]) => <label className="settings-check" key={id}>
        <input type="checkbox" aria-label={`Show ${label} in search`} checked={value[id]} disabled={disabled}
          onChange={event => onChange(id, event.target.checked)} /> {label}
      </label>)}
    </fieldset>)}
  </div>;
}

/** Search visibility is independent from whether a provider is connected. */
export function SourceToggles({ value, onSave }: {
  value: SourceVisibility;
  onSave: (value: SourceVisibility) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const change = async (id: keyof SourceVisibility, checked: boolean) => {
    if (saving) return;
    setSaving(true); setError('');
    try { await onSave({ ...value, [id]: checked }); }
    catch { setError('Could not save source visibility. Please try again.'); }
    finally { setSaving(false); }
  };

  return <section className="source-toggles" aria-label="Search sources" aria-busy={saving}>
    <h3>Show in Search</h3>
    <SearchSourceCheckboxes value={value} disabled={saving} onChange={(id, checked) => void change(id, checked)} />
    {error && <p role="alert">{error}</p>}
  </section>;
}
