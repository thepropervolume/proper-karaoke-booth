import { IonRadio, IonRadioGroup } from '@ionic/react';
import { colorPaletteOutline } from 'ionicons/icons';
import { SingerSettingsDisclosure } from './SingerSettingsDisclosure';

const colors = [
  { key: 'blue', label: 'Blue' },
  { key: 'purple', label: 'Purple' },
  { key: 'pink', label: 'Pink' },
] as const;
export type SingerVibe = typeof colors[number]['key'];
const key = 'tpv-mobile-vibe';
const defaultVibe: SingerVibe = 'pink';

export function readSingerVibe(): SingerVibe {
  try {
    const saved = localStorage.getItem(key);
    return colors.find(color => color.key === saved)?.key ?? defaultVibe;
  } catch { return defaultVibe; }
}

export function saveSingerVibe(vibe: SingerVibe): void {
  try { localStorage.setItem(key, vibe); }
  catch { /* The chosen color still applies to the open app. */ }
}

export function SingerVibeSetting({ value, onChange }: { value: SingerVibe; onChange: (value: SingerVibe) => void }) {
  return <SingerSettingsDisclosure title="Theme" icon={colorPaletteOutline} value={colors.find(color => color.key === value)?.label}>
    <IonRadioGroup className="singer-theme-colors" aria-label="Theme color" value={value}
      onIonChange={event => onChange(event.detail.value)}>
      {colors.map(color => <IonRadio key={color.key} value={color.key} data-color={color.key} justify="space-between">
        <span className="singer-theme-label"><span aria-hidden="true" className="singer-theme-swatch" />{color.label}</span>
      </IonRadio>)}
    </IonRadioGroup>
    <p className="mobile-quiet">Accent color on this device.</p>
  </SingerSettingsDisclosure>;
}
