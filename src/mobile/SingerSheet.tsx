import React, { useRef } from 'react';
import { createAnimation, IonButton, IonContent, IonIcon, IonModal } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';

const detents = [0, 0.82, 1];
const expandedDetents = [0, 1];

function enterSongSheet(modal: HTMLElement) {
  const animation = createAnimation().duration(160).easing('ease-out');
  const backdrop = modal.shadowRoot?.querySelector('[part="backdrop"]');
  if (backdrop) animation.addElement(backdrop).fromTo('opacity', 0, 'var(--backdrop-opacity)');
  return animation;
}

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
    breakpoints={expanded ? expandedDetents : detents} initialBreakpoint={expanded ? 1 : 0.82}
    keepContentsMounted={fitContent} enterAnimation={fitContent ? enterSongSheet : undefined}
    handle canDismiss={!busy} onDidDismiss={dismiss}
    onDidPresent={() => { if (focusField) ref.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus(); }}>
    {fitContent ? <div className="singer-song-sheet-scroll ion-content-scroll-host">{body}</div>
      : <IonContent className="singer-sheet-scroll">{body}</IonContent>}
  </IonModal>;
}
