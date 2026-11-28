export const LOGO_POSITIONS = [
  { id: 'classic', label: 'Centered during interlude' },
  { id: 'top-left', label: 'Top left' },
  { id: 'top-right', label: 'Top right' },
  { id: 'bottom-left', label: 'Bottom left' },
  { id: 'bottom-right', label: 'Bottom right' },
] as const;

export type LogoPosition = (typeof LOGO_POSITIONS)[number]['id'];

export function isLogoPosition(value: unknown): value is LogoPosition {
  return LOGO_POSITIONS.some(position => position.id === value);
}
