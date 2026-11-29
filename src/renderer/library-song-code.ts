import type { LibraryResultMetadata } from '../domain/library-result-fields';
import { karaokeBrand, karaokeTrackCode } from '../domain/karaoke-brand';
import { capturedMetadataValue } from '../domain/metadata';
import type { SongResult, SongResultProvider } from './unified-song-results';

const providerCodes: Partial<Record<SongResultProvider, string>> = {
  karafun: 'KV', partytyme: 'PT', sunfly: 'SF', stingray: 'SR',
};

function diskCode(row: SongResult, metadata: LibraryResultMetadata | undefined) {
  return karaokeTrackCode(metadata?.djCatalogNumber) ?? karaokeTrackCode(metadata?.filenameDjCode) ?? karaokeTrackCode(row.djCode);
}

export function djCodeForLibraryResult(row: SongResult, metadata?: LibraryResultMetadata): string {
  if (row.resultProvider === 'local') return diskCode(row, metadata)?.code ??
    karaokeBrand(capturedMetadataValue(row.metadataFields, 'brand'))?.code ?? '';
  if (row.resultProvider === 'karaokenerds') return karaokeTrackCode(row.catalogBrandCode ?? row.djCode)?.code ??
    karaokeBrand(row.source?.provider === 'youtube' ? row.source.brandSlug : undefined)?.code ??
    karaokeBrand(row.catalogBrandName)?.code ?? '';
  return providerCodes[row.resultProvider] ?? karaokeBrand(row.channelName)?.code ?? '';
}

export function brandForLibraryResult(row: SongResult, metadata?: LibraryResultMetadata): string {
  const explicit = capturedMetadataValue(row.metadataFields, 'brand');
  if (explicit) return karaokeBrand(explicit)?.name ?? explicit;
  const known = karaokeBrand(djCodeForLibraryResult(row, metadata));
  if (row.resultProvider === 'karaokenerds' && row.catalogBrandName) return row.catalogBrandName;
  if (known) return known.name;
  return row.resultProvider === 'karaokenerds' && row.source?.provider === 'youtube' ? row.source.brandSlug ?? '' : '';
}

export function trackNumberForLibraryResult(row: SongResult, metadata?: LibraryResultMetadata): string {
  if (row.resultProvider !== 'local') return '';
  return karaokeTrackCode(metadata?.djCatalogNumber)?.trackNumber ?? metadata?.filenameTrackNumber ??
    karaokeTrackCode(metadata?.filenameDjCode)?.trackNumber ?? row.trackNumber ?? karaokeTrackCode(row.djCode)?.trackNumber ?? '';
}
