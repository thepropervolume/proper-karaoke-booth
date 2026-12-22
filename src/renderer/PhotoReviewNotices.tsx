import { useEffect, useState } from 'react';
import type { HostPhotoReviewState } from '../domain/photo';
import { HostNotice } from './HostNotice';

/** One dismissible notice per currently pending preview. Dismissal leaves the photo in its private review queue. */
export function PhotoReviewNotices({ pending, onReview }: {
  pending: readonly Pick<HostPhotoReviewState['pending'][number], 'id' | 'singer'>[];
  onReview(): void;
}) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const activeIds = new Set(pending.map(photo => photo.id));
    setDismissed(current => {
      if ([...current].every(id => activeIds.has(id))) return current;
      return new Set([...current].filter(id => activeIds.has(id)));
    });
  }, [pending]);

  const visible = pending.filter(photo => !dismissed.has(photo.id));
  if (!visible.length) return null;
  return <aside className="photo-review-notices" aria-label="Photo review notifications">{visible.map(photo =>
    <HostNotice key={photo.id} title="Photo waiting for review" label={`Photo from ${photo.singer}`}
      message={`${photo.singer} submitted a photo.`} action={{ label: 'Review Photos', run: onReview }}
      onDismiss={() => setDismissed(current => new Set([...current, photo.id]))} />)}</aside>;
}
