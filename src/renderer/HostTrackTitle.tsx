import React from 'react';
import type { SongResult } from './unified-song-results';
import type { CatalogRequestTrack } from '../domain/catalog-request';

export type HostTrackReference = {
  versionId?: string;
  requestId?: string;
  title: string;
  artist?: string;
  result?: SongResult;
};
export type OpenHostTrack = (track: HostTrackReference, trigger: HTMLButtonElement) => void;
export type OpenCatalogHostTrack = (track: CatalogRequestTrack, trigger: HTMLButtonElement) => void;

export const HostTrackActions = React.createContext<{
  menu(track: HostTrackReference, event: React.MouseEvent): void;
  drag(track: HostTrackReference, event: React.DragEvent): void;
} | null>(null);

export function HostTrackTitle({ track, onOpen }: { track: HostTrackReference; onOpen?: OpenHostTrack }) {
  const actions = React.useContext(HostTrackActions);
  if (!onOpen) return <>{track.title}</>;
  return <button type="button" className="host-track-title" aria-haspopup="dialog" title={track.title}
    onContextMenu={event => {
      if (event.currentTarget.closest('[data-song-result]')) return;
      event.preventDefault(); event.stopPropagation();
      if (actions && !event.currentTarget.closest('dialog')) actions.menu(track, event);
      else onOpen(track,event.currentTarget);
    }}
    onDoubleClick={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation();
      onOpen(track, event.currentTarget);
    }}>{track.title}</button>;
}
