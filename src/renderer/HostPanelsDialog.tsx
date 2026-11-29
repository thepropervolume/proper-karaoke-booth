import { useEffect, useRef, useState } from 'react';
import { DEFAULT_HOST_VISIBLE_PANELS, HOST_PANELS, type HostVisiblePanels } from '../domain/host-layout';

export function HostPanelsDialog({ visible, onSave, onClose }: {
  visible: HostVisiblePanels;
  onSave(panels: HostVisiblePanels): Promise<void>;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<HostVisiblePanels | null>(null);
  const displayed = pending ?? visible;
  const saving = pending !== null;
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const save = async (panels: HostVisiblePanels) => {
    if (saving) return;
    setPending(panels);
    setError('');
    try { await onSave(panels); }
    catch { setError('Could not save the panel visibility. Check that KaraBooth can write to its settings file.'); }
    finally { setPending(null); }
  };
  return <dialog ref={dialog} className="settings-dialog workspace-view-dialog" aria-labelledby="host-panels-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={event => event.preventDefault()}>
      <h2 id="host-panels-title">Choose Visible Panels</h2>
      {HOST_PANELS.map(({ id, label }) => <label key={id} className="settings-check">
        <input type="checkbox" checked={displayed[id]} disabled={saving}
          onChange={event => void save({ ...visible, [id]: event.currentTarget.checked })} />
        {label}
      </label>)}
      {error && <p role="alert">{error}</p>}
      <div className="settings-actions">
        <button type="button" disabled={saving} onClick={() => void save({ ...DEFAULT_HOST_VISIBLE_PANELS })}>Reset Visible Panels</button>
        <button type="button" disabled={saving} className="primary" onClick={onClose}>Done</button>
      </div>
    </form>
  </dialog>;
}
