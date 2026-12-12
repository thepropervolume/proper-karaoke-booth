import type { ReactNode } from 'react';
import { IonAccordion, IonAccordionGroup, IonIcon, IonItem, IonLabel, IonNote } from '@ionic/react';
import { chevronForwardOutline } from 'ionicons/icons';

export function SingerSettingsDisclosure({ title, value, icon, children, onOpen }: {
  title: string;
  value?: string;
  icon?: string;
  children: ReactNode;
  onOpen?: () => void;
}) {
  return <IonAccordionGroup className="singer-settings-disclosure" onIonChange={event => {
    if (event.target === event.currentTarget && event.detail.value === 'open') onOpen?.();
  }}>
    <IonAccordion value="open" toggleIcon={chevronForwardOutline}>
      <IonItem slot="header" className="singer-settings-row" lines="none">
        {icon && <IonIcon slot="start" icon={icon} aria-hidden="true" />}
        <IonLabel>{title}</IonLabel>
        {value && <IonNote slot="end">{value}</IonNote>}
      </IonItem>
      <div slot="content" className="singer-settings-content">{children}</div>
    </IonAccordion>
  </IonAccordionGroup>;
}
