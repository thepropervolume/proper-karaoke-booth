import { useEffect, useRef, useState } from 'react';
import type { HostPhotoReviewState } from '../domain/photo';
import { HostNotice } from './HostNotice';

/** One dismissible notice per currently pending preview. Dismissal leaves the photo in its private review queue. */
export function PhotoReviewNotices({ pending, compact, onReview }: {
  pending: readonly Pick<HostPhotoReviewState['pending'][number], 'id' | 'singer'>[];
  compact: boolean;
  onReview(): void;
}) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const seen = useRef<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState({ key: '', text: '' });
  useEffect(() => {
    const activeIds = new Set(pending.map(photo => photo.id));
    const incoming = pending.filter(photo => !seen.current.has(photo.id));
    seen.current = activeIds;
    if (incoming.length) setAnnouncement({ key: incoming.map(photo => photo.id).join(','),
      text: incoming.map(photo => `${photo.singer} submitted a photo for review.`).join(' ') });
    setDismissed(current => {
      if ([...current].every(id => activeIds.has(id))) return current;
      return new Set([...current].filter(id => activeIds.has(id)));
    });
  }, [pending]);

  const visible = pending.filter(photo => !dismissed.has(photo.id));
  const count = visible.length;
  const dismiss = (ids: readonly string[]) => setDismissed(current => new Set([...current, ...ids]));
  return <>
    <span className="room-photo-review__announcement" aria-live="polite" aria-atomic="true">
      <span key={announcement.key}>{compact ? announcement.text : ''}</span>
    </span>
    {!!count && <aside className="photo-review-notices" aria-label="Photo review notifications">
      {compact ? <HostNotice title={`${count} ${count === 1 ? 'photo' : 'photos'} waiting for review`}
        action={{ label: 'Review Photos', run: onReview }} onDismiss={() => dismiss(visible.map(photo => photo.id))} />
        : visible.map(photo => <HostNotice key={photo.id} title="Photo waiting for review" label={`Photo from ${photo.singer}`}
          message={`${photo.singer} submitted a photo.`} action={{ label: 'Review Photos', run: onReview }}
          onDismiss={() => dismiss([photo.id])} />)}
    </aside>}
  </>;
}
