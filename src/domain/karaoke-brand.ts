import catalog from './karaoke-brands.v1.json';

export type KaraokeBrand = { code: string; name: string; aliases: readonly string[] };
export const KARAOKE_BRANDS: readonly KaraokeBrand[] = catalog.brands;
const key = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[^a-z0-9]/g, '');
const byAlias = new Map<string, KaraokeBrand>(KARAOKE_BRANDS.flatMap(brand =>
  [brand.code, brand.name, ...brand.aliases].map(alias => [key(alias), brand] as const)));

export function karaokeBrand(input: string | null | undefined): KaraokeBrand | undefined {
  return input ? byAlias.get(key(input)) : undefined;
}

/** Catalogue numbers such as PVOL-0123 can provide both fields, but show only the prefix as DJ Code. */
export function karaokeTrackCode(input: string | null | undefined): { code: string; trackNumber?: string } | undefined {
  const raw = input?.trim().normalize('NFKC');
  if (!raw) return undefined;
  const exact = karaokeBrand(raw);
  if (exact) return { code: exact.code };
  const numbered = /^([a-z0-9][a-z0-9_-]{0,38}?)[- _](\d+)$/i.exec(raw);
  const prefix = numbered?.[1] ?? raw;
  if (!/^(?=.*[A-Z])[A-Z0-9][A-Z0-9_-]{0,39}$/i.test(prefix)) return undefined;
  const code = karaokeBrand(prefix)?.code ?? prefix.toUpperCase();
  return numbered ? { code, trackNumber: numbered[2] } : { code };
}
