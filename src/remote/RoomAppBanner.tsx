import { useState } from 'react';
import { mobileRoomInviteUrl } from './internet-session-control';
import './room-app-banner.css';

const appStore = 'https://apps.apple.com/app/id6838505810';
const playStore = 'https://play.google.com/store/apps/details?id=com.thepropervolume.karaoke';
const dismissalKey = 'tpv-room-app-banner-dismissed';

function browserRoomAppLinks(slug: string, userAgent: string, touchPoints: number) {
  const roomUrl = mobileRoomInviteUrl(slug);
  if (!roomUrl) return;
  if (/Android/i.test(userAgent)) {
    return {
      open: roomUrl.replace(/^https:\/\//, 'intent://') +
        '#Intent;scheme=https;package=com.thepropervolume.karaoke;S.browser_fallback_url=' + encodeURIComponent(roomUrl) + ';end',
      install: playStore,
      store: 'Google Play',
    };
  }
  if (/iPhone|iPad|iPod/i.test(userAgent) || /Macintosh/i.test(userAgent) && touchPoints > 1)
    return { open: roomUrl, install: appStore, store: 'App Store' };
}

export function RoomAppBanner({ slug }: { slug: string }) {
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(dismissalKey) === 'yes'; }
    catch { return false; }
  });
  const links = browserRoomAppLinks(slug, navigator.userAgent, navigator.maxTouchPoints);
  if (dismissed || !links) return null;
  return <aside className="room-app-banner" aria-label="KaraBooth mobile app">
    <strong>KaraBooth</strong>
    <div className="room-app-banner-actions">
      <a href={links.install} rel="noreferrer" aria-label={'Get on ' + links.store}>Get the App</a>
      <a href={links.open}>Open in App</a>
    </div>
    <button type="button" aria-label="Dismiss app offer" onClick={() => {
      setDismissed(true);
      try { sessionStorage.setItem(dismissalKey, 'yes'); } catch { /* Storage may be unavailable. */ }
    }}><span aria-hidden="true">×</span></button>
  </aside>;
}
