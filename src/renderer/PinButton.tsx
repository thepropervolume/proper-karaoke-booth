import React from 'react';
import type { LibraryLink, LibraryNavigation } from './LibraryNavigation';

function PinIcon({ pinned }: { pinned: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="m14 3 7 7-2 2-2-1-4 5v4l-9-9h4l5-4-1-2z" fill={pinned ? 'currentColor' : 'none'} />
    <path d="M8.5 15.5 3 21" />
  </svg>;
}

export function PinButton({ navigation, link, onUnpin }: {
  navigation: LibraryNavigation; link: LibraryLink; onUnpin?(button: HTMLButtonElement): void;
}) {
  const pinned = navigation.isPinned(link);
  const label = pinned ? 'Unpin ' + link.label : 'Pin ' + link.label + ' to sidebar';
  return <button className="library-pin" type="button" aria-label={label} title={label} aria-pressed={pinned}
    onClick={event => {
      event.stopPropagation();
      if (pinned) onUnpin?.(event.currentTarget);
      navigation.togglePin(link);
    }}>
    <PinIcon pinned={pinned} />
  </button>;
}
