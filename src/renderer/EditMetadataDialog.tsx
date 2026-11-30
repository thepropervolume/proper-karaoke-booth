import React, { useEffect, useRef, useState } from 'react';
import type { Version } from '../domain/index';
import { MAX_HOST_SONG_NOTES_LENGTH, MAX_HOST_SONG_TAG_LENGTH, MAX_HOST_SONG_TAGS, parseHostSongAnnotations, type HostSongAnnotations } from '../domain/host-song-annotations';
import type { EmbeddedMetadataResult } from '../main/embedded-metadata';

const inspectionMessage: Record<Exclude<EmbeddedMetadataResult['status'], 'ready'>, string> = {
  busy: 'A previous tag check is finishing. Try again shortly.',
  cancelled: 'Tag check cancelled.',
  unavailable: 'Could not read embedded tags from this file. Check its availability and try again.',
  changed: 'The source differs from the imported recording. Relink the original video to read its tags.',
  unsupported: 'Embedded tag preview is available for original local MP4 files.',
  'tool-missing': 'FFprobe is unavailable. Add FFprobe to PATH to read embedded tags.',
};

export function EditMetadataDialog({ version, onSave, onClose }: {
  version: Version; onSave: (title: string, artist: string, isDuet: boolean, annotations?: HostSongAnnotations) => Promise<void>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(version.title);
  const [artist, setArtist] = useState(version.artist);
  const [isDuet, setIsDuet] = useState(version.isDuet ?? false);
  const [hostTags, setHostTags] = useState(version.hostAnnotations?.tags.join(', ') ?? '');
  const [hostNotes, setHostNotes] = useState(version.hostAnnotations?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tags, setTags] = useState<EmbeddedMetadataResult | null>(null);
  const [reading, setReading] = useState(false);
  const readRequest = useRef<string | null>(null);
  const currentVersion = useRef(version.id);
  currentVersion.current = version.id;
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  useEffect(() => {
    setTitle(version.title); setArtist(version.artist); setIsDuet(version.isDuet ?? false);
    setHostTags(version.hostAnnotations?.tags.join(', ') ?? ''); setHostNotes(version.hostAnnotations?.notes ?? '');
    setTags(null); setReading(false);
    return () => {
      const request = readRequest.current;
      readRequest.current = null;
      if (request) void window.tpv.cancelEmbeddedMetadata(request).catch(() => {});
    };
  }, [version.id]);

  const readTags = async () => {
    if (readRequest.current) return;
    const request = crypto.randomUUID();
    readRequest.current = request;
    setReading(true); setTags(null);
    try {
      const result = await window.tpv.readEmbeddedMetadata(version.id, request);
      if (readRequest.current === request && currentVersion.current === version.id) setTags(result);
    } catch { if (readRequest.current === request && currentVersion.current === version.id) setTags({ status: 'unavailable' }); }
    finally {
      if (readRequest.current === request) { readRequest.current = null; setReading(false); }
    }
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const annotations = version.source ? undefined : parseHostSongAnnotations({
      tags: hostTags.split(/[,\r\n]+/u).map(tag => tag.trim()).filter(Boolean),
      notes: hostNotes,
    });
    if (annotations === null) {
      setError(`Enter up to ${MAX_HOST_SONG_TAGS} tags of ${MAX_HOST_SONG_TAG_LENGTH} characters each, and use plain text for notes.`);
      return;
    }
    setSaving(true); setError('');
    try { await onSave(title.trim(), artist.trim(), isDuet, annotations); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSaving(false); }
  };
  const taggedTitle = tags?.status === 'ready' ? tags.title : null;
  const taggedArtist = tags?.status === 'ready' ? tags.artist : null;
  return <dialog ref={dialog} className="settings-dialog" aria-labelledby="edit-song-title" onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={event => void submit(event)}>
      <h2 id="edit-song-title">Edit song details</h2>
      <label>Title<input required maxLength={500} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>Artist<input maxLength={500} value={artist} onChange={event => setArtist(event.target.value)} /></label>
      {!version.source && <section aria-label="Embedded metadata preview">
        <button type="button" disabled={saving || reading} onClick={() => void readTags()}>Read Embedded Tags</button>
        {reading && <p role="status">Checking the original file…</p>}
        {tags?.status === 'ready' && (taggedTitle || taggedArtist ? <>
          <p role="status">Effective container tags reported by FFprobe. Choose the fields to copy into this edit.</p>
          {taggedTitle && <div className="track-row"><div><strong>Tagged Title</strong><small>{taggedTitle}</small></div>
            <button type="button" disabled={saving} onClick={() => setTitle(taggedTitle)}>Use Tagged Title</button></div>}
          {taggedArtist && <div className="track-row"><div><strong>Tagged Artist</strong><small>{taggedArtist}</small></div>
            <button type="button" disabled={saving} onClick={() => setArtist(taggedArtist)}>Use Tagged Artist</button></div>}
        </> : <p role="status">FFprobe found no usable title or artist tags.</p>)}
        {tags && tags.status !== 'ready' && <p role="status">{inspectionMessage[tags.status]}</p>}
      </section>}
      <label className="settings-check"><input type="checkbox" checked={isDuet} onChange={event => setIsDuet(event.target.checked)} /> Duet</label>
      {!version.source && <>
        <div className="settings-field">
          <label htmlFor="edit-host-tags">Host tags</label>
          <textarea id="edit-host-tags" rows={2} maxLength={MAX_HOST_SONG_TAGS * (MAX_HOST_SONG_TAG_LENGTH + 2)}
            value={hostTags} onChange={event => setHostTags(event.target.value)} aria-describedby="host-tag-help" />
          <small id="host-tag-help">Separate tags with commas or new lines. You can use words or phrases.</small>
        </div>
        <div className="settings-field">
          <label htmlFor="edit-host-notes">Private notes</label>
          <textarea id="edit-host-notes" rows={3} maxLength={MAX_HOST_SONG_NOTES_LENGTH}
            value={hostNotes} onChange={event => setHostNotes(event.target.value)} aria-describedby="host-notes-help" />
          <small id="host-notes-help">Visible only in the desktop host library.</small>
        </div>
      </>}
      <p className="muted">Changes apply to your local library.</p>
      {error && <p role="alert">Could not save song details: {error}</p>}
      <div className="settings-actions"><button type="button" onClick={onClose} disabled={saving}>Cancel</button><button className="primary" type="submit" disabled={saving || !title.trim()}>Save details</button></div>
    </form>
  </dialog>;
}
