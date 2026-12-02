import { karaokeBrand } from '../domain/karaoke-brand';

export function fullProducerCatalogNumber(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 128) return undefined;
  const match = /^([A-Z0-9]+(?:[-_][A-Z0-9]+)*)-([0-9]{1,32})$/i.exec(value);
  if (!match || match[0] !== value || match[1].length > 40 || !/[A-Z]/i.test(match[1])) return undefined;
  return value.toUpperCase();
}

/** The catalog transports full producer codes, never prefix-only or feed IDs. */
export function parseProducerCatalogNumber(value: unknown, brandCode: unknown): string | undefined {
  const number = fullProducerCatalogNumber(value);
  if (!number || typeof brandCode !== 'string') return undefined;
  const prefix = number.slice(0, number.lastIndexOf('-'));
  const producerBrand = karaokeBrand(prefix)?.code ?? prefix;
  const brand = karaokeBrand(brandCode)?.code ?? brandCode.toUpperCase();
  return producerBrand === brand ? number : undefined;
}

export function verifiedProducerCatalogNumber(brandCode: unknown, value: unknown, source: unknown): string | undefined {
  return source === 'host-confirmed' || source === 'creator-catalog' ? parseProducerCatalogNumber(value, brandCode) : undefined;
}
