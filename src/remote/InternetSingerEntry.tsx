import React, { useEffect, useState } from 'react';
import { SingerClient } from './client';
import { SingerPage } from './SingerPage';
import { RoomAppBanner } from './RoomAppBanner';
import { InternetSessionEnded, SHOW_UNAVAILABLE_MESSAGE, internetGuestTransport, lookupInternetSingerRoom } from './internet-transport';

/** No credentials are persisted. A changed generation creates a new, explicitly joined page. */
export function InternetSingerEntry({ slug }: { slug: string }) {
  const [client, setClient] = useState<SingerClient | null>(null);
  const [message, setMessage] = useState('Connecting to the show…');
  const [attempt, setAttempt] = useState(0), [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true; setLoading(true); setClient(null); setMessage('Connecting to the show…');
    void lookupInternetSingerRoom(slug).then(room => {
      if (!active) return;
      if (!room.online) { setMessage(SHOW_UNAVAILABLE_MESSAGE); return; }
      const transport = internetGuestTransport(room, { onEnded: () => {
        if (active) { setClient(null); setMessage(SHOW_UNAVAILABLE_MESSAGE); }
      } });
      setClient(new SingerClient(transport, ''));
    }).catch(error => {
      if (active) setMessage(error instanceof InternetSessionEnded ? SHOW_UNAVAILABLE_MESSAGE :
        'Could not check this show. Try again or check the link with your host.');
    })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [slug, attempt]);
  if (client) return <SingerPage client={client} publicSlug={slug} />;
  return <main className="singer-page"><RoomAppBanner slug={slug} /><header><h1>The Proper Volume Karaoke</h1></header>
    <p role="status">{message}</p><button type="button" disabled={loading} onClick={() => setAttempt(value => value + 1)}>Check Session</button>
    {!loading && <p><a href="/app/?rooms=1">Find a Room</a></p>}
  </main>;
}
