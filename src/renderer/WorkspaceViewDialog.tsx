import React, { useEffect, useRef, useState } from 'react';
import { findHostWorkspaceView, MAX_WORKSPACE_VIEW_NAME, type HostWorkspaceView } from '../domain/host-layout';

export function WorkspaceViewDialog({ views, selectedName, onSave, onClose }: {
  views: readonly HostWorkspaceView[];
  selectedName: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(selectedName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const existing = findHostWorkspaceView(views, name);
  useEffect(() => { dialog.current?.showModal(); }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    setError('');
    try {
      await onSave(name);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setSaving(false);
    }
  };

  return <dialog ref={dialog} className="settings-dialog workspace-view-dialog" aria-labelledby="workspace-view-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={event => void submit(event)}>
      <h2 id="workspace-view-title">Save Current View</h2>
      <label>View name<input autoFocus value={name} required maxLength={MAX_WORKSPACE_VIEW_NAME} disabled={saving}
        onChange={event => setName(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="settings-actions">
        <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" className="primary" disabled={saving || !name.trim()}>{existing ? 'Replace View' : 'Save View'}</button>
      </div>
    </form>
  </dialog>;
}
