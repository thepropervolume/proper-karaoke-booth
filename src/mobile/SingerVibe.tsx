import { IonIcon } from '@ionic/react';
import { colorPaletteOutline, chevronForwardOutline } from 'ionicons/icons';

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
  return <details className="singer-vibe-setting">
    <summary>
      <IonIcon icon={colorPaletteOutline} aria-hidden="true" /> Vibe
      <span>{colors.find(color => color.key === value)?.label}</span>
      <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
    </summary>
    <fieldset aria-label="Vibe color">
      {colors.map(color => <label key={color.key} data-color={color.key}>
        <input type="radio" name="singer-vibe" checked={value === color.key} onChange={() => onChange(color.key)} />
        <span aria-hidden="true" className="singer-vibe-swatch" />
        {color.label}
      </label>)}
    </fieldset>
    <p>Accent color on this device.</p>
  </details>;
}
