import { IonIcon } from '@ionic/react';
import { musicalNotesOutline } from 'ionicons/icons';
import type { SourceId } from '../domain/settings';

export function SongArtwork({ source }: { source?: SourceId }) {
  return <span aria-hidden="true" className={'singer-artwork source-' + (source ?? 'local')}>
    <IonIcon icon={musicalNotesOutline} />
  </span>;
}
