import React, { useState } from 'react';
import { isManagedLibraryProvider, type ManagedLibraryStatus } from '../domain/managed-library';
import type { SourceVisibility } from '../domain/settings';

const SOURCE_GROUPS: ReadonlyArray<{
  title: string; items: ReadonlyArray<readonly [keyof SourceVisibility, string]>;
}> = [
  { title: 'My Sources', items: [['local', 'Filesystem'], ['dropbox', 'Dropbox'], ['google-drive', 'Google Drive'], ['ftp', 'FTP / SFTP']] },
  { title: 'Community', items: [['karaokenerds', 'Karaoke Nerds']] },
  { title: 'Commercial', items: [['karafun', 'KaraFun'], ['partytyme', 'Party Tyme']] },
  { title: 'Browser Playback', items: [['singa', 'Singa']] },
  { title: 'Unmanaged', items: [['youtube', 'YouTube']] },
];

export function SearchSourceCheckboxes({ value, disabled, dropboxConfigured, dropboxControls, managedSources, onChange }: {
  value: SourceVisibility; disabled?: boolean; dropboxConfigured?: boolean; dropboxControls?: React.ReactNode; managedSources?: ManagedLibraryStatus['sources']; onChange(id: keyof SourceVisibility, checked: boolean): void;
}) {
  return <div className="source-toggles__list">
    {SOURCE_GROUPS.map(group => <fieldset key={group.title} className="source-toggles__group">
      <legend>{group.title}</legend>
      {group.items.filter(([id]) => (id !== 'dropbox' || dropboxConfigured) && (!isManagedLibraryProvider(id) || managedSources?.[id].supported)).map(([id, label]) => <label className="settings-check" key={id}>
        <input type="checkbox" aria-label={`Show ${label} in search`} checked={value[id]} disabled={disabled}
          onChange={event => onChange(id, event.target.checked)} /> {label}
      </label>)}
      {group.title === 'My Sources' && dropboxConfigured && dropboxControls}
    </fieldset>)}
  </div>;
}

/** Search visibility is independent from whether a provider is connected. */
export function SourceToggles({ value, dropboxConfigured, dropboxControls, managedSources, onSave }: {
  value: SourceVisibility; dropboxConfigured?: boolean; dropboxControls?: React.ReactNode; managedSources?: ManagedLibraryStatus['sources'];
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
    <SearchSourceCheckboxes value={value} disabled={saving} dropboxConfigured={dropboxConfigured} dropboxControls={dropboxControls} managedSources={managedSources} onChange={(id, checked) => void change(id, checked)} />
    {error && <p role="alert">{error}</p>}
  </section>;
}
