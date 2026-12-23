import { Capacitor, registerPlugin } from '@capacitor/core';
import { mobileRoomInviteUrl } from '../remote/internet-session-control';

const nativeShare = registerPlugin<{ share(options: { title: string; text: string; url: string; dialogTitle: string }): Promise<unknown> }>('Share');
const nativeBrowser = registerPlugin<{ open(options: { url: string }): Promise<void> }>('Browser');
export const CUSTOM_REQUEST_URL = 'https://thepropervolume.com/song-request/#request-form';

/** Generate an ordinary public join invitation. The slug is the only room data shared. */
export function singerInvite(slug: string, name: string) {
  const url = mobileRoomInviteUrl(slug);
  if (!url) return null;
  const room = name.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim().slice(0, 100) || slug;
  return { title: 'Karaoke Room Invitation', text: 'Join me for karaoke in ' + room + '!', url };
}

export type SingerInvite = NonNullable<ReturnType<typeof singerInvite>>;

export const invitationMessage = (invite: SingerInvite) => invite.text + '\n' + invite.url;

export function canShareInvitation() {
  return Capacitor.isPluginAvailable('Share') || typeof navigator.share === 'function';
}

export async function shareSingerLink(invite: SingerInvite, dialogTitle: string) {
  if (Capacitor.isPluginAvailable('Share')) {
    await nativeShare.share({ ...invite, dialogTitle });
  } else {
    await navigator.share({ text: invitationMessage(invite) });
  }
}

export function shareSingerInvite(invite: SingerInvite) { return shareSingerLink(invite, 'Invite to Karaoke'); }

export function openNativeSongRequest(): Promise<void> | null {
  return Capacitor.isPluginAvailable('Browser') ? nativeBrowser.open({ url: CUSTOM_REQUEST_URL }) : null;
}
