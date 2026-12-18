import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { INTERNET_QUEUE_ORIGIN, mobileRoomInviteSlug } from '../remote/internet-session-control';

interface AppLinks {
  getLaunchUrl(): Promise<{ url?: string } | undefined>;
  getState(): Promise<{ isActive: boolean }>;
  addListener(name: 'appUrlOpen', listener: (event: { url: string }) => void): Promise<PluginListenerHandle>;
  addListener(name: 'appStateChange', listener: (state: { isActive: boolean }) => void): Promise<PluginListenerHandle>;
}

const app = registerPlugin<AppLinks>('App');
const httpQueueOrigin = INTERNET_QUEUE_ORIGIN.replace('https:', 'http:');

/** Subscribe to verified phone links. The caller owns sign-in, room rules and admission. */
export function listenForNativeRoomInvites(onInvite: (slug: string) => void): () => void {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('App')) return () => {};
  let stopped = false;
  let receivedLink = false;
  let lastInvite: { slug: string; receivedAt: number } | undefined;

  const deliver = (url: string) => {
    if (stopped || !url) return;
    // Android verifies both schemes. Resolve accepted links against HTTPS only.
    const secureUrl = url.startsWith(httpQueueOrigin + '/')
      ? INTERNET_QUEUE_ORIGIN + url.slice(httpQueueOrigin.length)
      : url;
    const slug = mobileRoomInviteSlug(secureUrl);
    if (!slug) return;
    receivedLink = true;
    const receivedAt = Date.now();
    // A cold launch can arrive through both the retained URL event and the launch lookup.
    if (lastInvite?.slug === slug && receivedAt - lastInvite.receivedAt < 1_000) return;
    lastInvite = { slug, receivedAt };
    onInvite(slug);
  };
  const listener = app.addListener('appUrlOpen', ({ url }) => deliver(url));
  void listener.then(async () => {
    if (stopped || receivedLink) return;
    const launch = await app.getLaunchUrl();
    if (!receivedLink && launch?.url) deliver(launch.url);
  }).catch(() => {});

  return () => {
    stopped = true;
    void listener.then(handle => handle.remove()).catch(() => {});
  };
}

/** The native WebView can suspend timers without a reliable browser visibility event. */
export function listenForNativeAppState(onChange: (active: boolean) => void): () => void {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('App')) return () => {};
  let stopped = false;
  let received = false;
  const listener = app.addListener('appStateChange', ({ isActive }) => {
    received = true;
    if (!stopped) onChange(isActive);
  });
  void listener.then(async () => {
    if (received || stopped) return;
    const state = await app.getState();
    if (!received && !stopped) onChange(state.isActive);
  }).catch(() => {});
  return () => {
    stopped = true;
    void listener.then(handle => handle.remove()).catch(() => {});
  };
}
