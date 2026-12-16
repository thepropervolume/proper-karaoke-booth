import React, { useRef } from 'react';
import { IonButton, IonContent, IonIcon, IonModal } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';

const detents = [0, 0.82, 1];
const expandedDetents = [0, 1];

export function SingerSheet({ title, dismiss, busy, focusField, fullHeight, onPresented, children }: {
  title: string;
  dismiss: () => void;
  busy: boolean;
  focusField?: boolean;
  fullHeight?: boolean;
  onPresented?: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLIonModalElement>(null);
  const className = 'singer-sheet' + (fullHeight ? ' singer-sheet-full' : '');
  const body = <div className="singer-sheet-body">
    <header className="singer-sheet-heading">
      <h2>{title}</h2>
      <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round"
        disabled={busy} aria-label="Close" onClick={() => void ref.current?.dismiss()}>
        <IonIcon icon={closeOutline} aria-hidden="true" />
      </IonButton>
    </header>
    {children}
  </div>;
  return <IonModal ref={ref} isOpen className={className} aria-label={title}
    breakpoints={fullHeight ? expandedDetents : detents} initialBreakpoint={fullHeight ? 1 : 0.82}
    handle canDismiss={!busy} onDidDismiss={dismiss}
    onDidPresent={() => {
      if (focusField) ref.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
      onPresented?.();
    }}>
    <IonContent className="singer-sheet-scroll">{body}</IonContent>
  </IonModal>;
}
