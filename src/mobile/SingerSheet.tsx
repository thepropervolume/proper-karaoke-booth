import React, { useRef } from 'react';
import { IonButton, IonContent, IonIcon, IonModal } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';

const detents = [0, 0.82, 1];
const fullHeightDetents = [0, 1];

export function SingerSheet({ title, dismiss, busy, focusField, fullHeight = false, children }: {
  title: string;
  dismiss: () => void;
  busy: boolean;
  focusField?: boolean;
  fullHeight?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLIonModalElement>(null);
  return <IonModal ref={ref} isOpen className={fullHeight ? 'singer-sheet singer-sheet-full' : 'singer-sheet'} aria-label={title}
    breakpoints={fullHeight ? fullHeightDetents : detents} initialBreakpoint={fullHeight ? 1 : 0.82}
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
