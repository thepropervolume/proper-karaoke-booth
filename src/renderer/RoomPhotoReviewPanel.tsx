import { useEffect, useRef, useState } from 'react';
import type { HostPhotoReviewState } from '../domain/photo';
import './room-photo-review.css';

export type HostPhotoReviewBridge = {
  list(showId: string): Promise<HostPhotoReviewState>;
  show(showId: string, id: string): Promise<HostPhotoReviewState>;
  discard(showId: string, id: string): Promise<HostPhotoReviewState>;
  clear(showId: string): Promise<HostPhotoReviewState>;
  setRequired(showId: string, required: boolean): Promise<HostPhotoReviewState>;
  subscribe(callback: () => void): () => void;
};

type Action = { type: 'show' | 'discard'; id: string } | { type: 'clear' } | { type: 'set-required'; required: boolean };
type Review = { showId: string; photos?: HostPhotoReviewState; working?: Action['type']; error?: string };
const expiresAt = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
const loadError = 'Could not load photos. Try Refresh.';
const actionErrors: Record<Action['type'], string> = {
  show: 'Could not show this photo. It may have expired or the singer display may be unavailable.',
  discard: 'Could not discard this photo. It may have expired.',
  clear: 'Could not clear the singer display. Refresh and try again.',
  'set-required': 'Could not save the photo display preference. Refresh and try again.',
};

export function useHostPhotoReview(showId: string | undefined, bridge: HostPhotoReviewBridge | undefined) {
  const [review, setReview] = useState<Review>();
  const controls = useRef<{ refresh(): void; act(action: Action): void } | null>(null);

  useEffect(() => {
    if (!showId || !bridge) return;
    let alive = true, revision = 0;
    let current: Review = { showId };
    const publish = (patch: Partial<Omit<Review, 'showId'>>) => {
      if (!alive) return;
      current = { ...current, ...patch };
      setReview(current);
    };
    const refresh = async () => {
      const request = ++revision;
      try {
        const photos = await bridge.list(showId);
        if (request === revision) publish({ photos, ...(current.error === loadError ? { error: undefined } : {}) });
      } catch {
        if (request === revision) publish({ error: current.error ?? loadError });
      }
    };
    let actionSequence = 0;
    const act = async (action: Action) => {
      if (current.working && !(current.working === 'show' && action.type === 'clear')) return;
      const sequence = ++actionSequence;
      revision++;
      publish({ working: action.type, error: undefined });
      try {
        const photos = await (action.type === 'clear' ? bridge.clear(showId)
          : action.type === 'set-required' ? bridge.setRequired(showId, action.required)
          : bridge[action.type](showId, action.id));
        if (!alive || sequence !== actionSequence) return;
        revision++;
        publish({ photos });
        void refresh();
      } catch {
        if (!alive || sequence !== actionSequence) return;
        publish({ error: actionErrors[action.type] });
        void refresh();
      } finally {
        if (sequence === actionSequence) publish({ working: undefined });
      }
    };
    controls.current = { refresh: () => { publish({ error: undefined }); void refresh(); }, act };
    publish({});
    const unsubscribe = bridge.subscribe(() => void refresh());
    void refresh();
    return () => { alive = false; controls.current = null; unsubscribe(); };
  }, [bridge, showId]);

  return {
    review: review?.showId === showId ? review : undefined,
    refresh: () => controls.current?.refresh(),
    act: (action: Action) => controls.current?.act(action),
  };
}

export function RoomPhotoReviewPanel({ controller }: { controller: ReturnType<typeof useHostPhotoReview> }) {
  const { review, refresh, act } = controller;
  const { photos, working, error } = review ?? {};
  const pending = photos?.pending ?? [];
  const heading = useRef<HTMLHeadingElement>(null);
  const presenting = photos?.presenting || working === 'show';
  const clearingAvailable = (!working || working === 'show') && (photos?.showing || presenting);
  const reviewRequired = !photos || !('reviewRequired' in photos) || photos.reviewRequired !== false;

  return <section className="room-photo-review" aria-labelledby="room-photo-review-heading">
    <header className="room-photo-review__header">
      <h2 id="room-photo-review-heading" ref={heading} tabIndex={-1}>Photo Review</h2>
      <button type="button" disabled={!!working} onClick={refresh}>Refresh</button>
    </header>
    <fieldset className="room-photo-review__mode" disabled={!photos || !!working && working !== 'set-required'}
      aria-busy={working === 'set-required'}
      aria-describedby="room-photo-review-mode-description">
      <legend>Guest photo approval</legend>
      <div className="room-photo-review__options">
        <label><input type="radio" name="photo-review-mode" checked={reviewRequired}
          onChange={() => act({ type: 'set-required', required: true })} /> Review before display</label>
        <label><input type="radio" name="photo-review-mode" checked={!reviewRequired}
          onChange={() => act({ type: 'set-required', required: false })} /> Allow live photos</label>
      </div>
      <p id="room-photo-review-mode-description" className="muted">
        {reviewRequired ? 'Guest photos wait here until you choose Show. Pending photos expire automatically.'
          : 'Guests can choose to show new photos directly on the singer display. Photos already waiting still need review.'}
        {' '}This setting is saved for future shows.
      </p>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="room-photo-review__display">
      <p role="status">
        {presenting ? 'Sending photo to the singer display…' : photos?.showing ? 'A photo is on the singer display.'
          : pending.length ? `${pending.length} ${pending.length === 1 ? 'photo' : 'photos'} waiting for review.`
          : photos ? 'No photos waiting for review.' : error ? '' : 'Loading photos…'}
      </p>
      {clearingAvailable && <button type="button" onClick={() => {
        heading.current?.focus();
        act({ type: 'clear' });
      }}>Clear from Screen</button>}
    </div>
    {!!pending.length && <ul className="room-photo-review__list" aria-label="Photos waiting for review">
      {pending.map(photo => <li className="room-photo-review__item" key={photo.id}>
        <img src={photo.dataUrl} alt={`Photo submitted by ${photo.singer}`} />
        <div className="room-photo-review__details">
          <h3>{photo.singer}</h3>
          <p className="muted">Expires at <time dateTime={new Date(photo.expiresAt).toISOString()}>{expiresAt.format(photo.expiresAt)}</time></p>
          <div className="room-photo-review__actions">
            <button type="button" className="primary" disabled={!!working || !!photos?.showing || presenting}
              aria-label={`Show photo from ${photo.singer}`} onClick={() => {
                heading.current?.focus();
                act({ type: 'show', id: photo.id });
              }}>Show</button>
            <button type="button" disabled={!!working} aria-label={`Discard photo from ${photo.singer}`} onClick={() => {
              heading.current?.focus();
              act({ type: 'discard', id: photo.id });
            }}>Discard</button>
          </div>
        </div>
      </li>)}
    </ul>}
  </section>;
}
