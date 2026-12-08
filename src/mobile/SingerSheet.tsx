import React, { useRef } from 'react';
import { IonButton, IonContent, IonIcon, IonModal } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';

const detents = [0, 0.82, 1];
const expandedDetents = [0, 1];

export function SingerSheet({ title, dismiss, busy, focusField, fitContent, fullHeight, children }: {
  title: string;
  dismiss: () => void;
  busy: boolean;
  focusField?: boolean;
  fitContent?: boolean;
  fullHeight?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLIonModalElement>(null);
  const expanded = fitContent || fullHeight;
  const className = 'singer-sheet' + (fullHeight ? ' singer-sheet-full' : fitContent ? ' singer-song-sheet' : '');
  return <IonModal ref={ref} isOpen className={className} aria-label={title}
    breakpoints={expanded ? expandedDetents : detents} initialBreakpoint={expanded ? 1 : 0.82}
    handle canDismiss={!busy} onDidDismiss={dismiss}
    onDidPresent={() => { if (focusField) ref.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus(); }}>
    <IonContent className="singer-sheet-scroll">
      <div className="singer-sheet-body">
        <header className="singer-sheet-heading">
          <h2>{title}</h2>
          <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round"
            disabled={busy} aria-label="Close" onClick={() => void ref.current?.dismiss()}>
            <IonIcon icon={closeOutline} aria-hidden="true" />
          </IonButton>
        </header>
        {children}
      </div>
    </IonContent>
  </IonModal>;
}
