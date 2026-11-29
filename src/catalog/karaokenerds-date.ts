import { libraryDate } from '../domain/library-result-fields';

/** The feed's Created field is the catalog addition date, independent of video publication. */
export function karaokeNerdsAddedDay(value: string | null): string | undefined {
  if (!value) return;
  const legacy = /^\/Date\((-?\d{1,15})(?:[+-]\d{4})?\)\/$/.exec(value);
  if (!legacy) return libraryDate(value);
  const epoch = Number(legacy[1]);
  if (epoch < 0 || epoch > 253_402_300_799_999) return;
  return new Date(epoch).toISOString().slice(0, 10);
}
