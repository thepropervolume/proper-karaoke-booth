import type { RemoteTransferConnection } from './remote-transfer';

export const MANAGED_LIBRARY_PROVIDERS = ['google-drive', 'ftp'] as const;
export type ManagedLibraryProvider = typeof MANAGED_LIBRARY_PROVIDERS[number];
export type ManagedLibrarySource = { provider: ManagedLibraryProvider; libraryId: string; fileId: string; contentRevision: string };

export const isManagedLibraryProvider = (value: unknown): value is ManagedLibraryProvider =>
  value === 'google-drive' || value === 'ftp';

const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function isManagedLibrarySource(value: unknown): value is ManagedLibrarySource {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 4 && isManagedLibraryProvider(record.provider) &&
    isHash(record.libraryId) && isHash(record.fileId) && isHash(record.contentRevision);
}

/** Files indexed by the host retain their date and removal status, even when stored remotely. */
export function isIndexedLibrarySource(source: unknown): boolean {
  return source === undefined || isManagedLibrarySource(source);
}

export const MANAGED_LIBRARY_LABELS: Record<ManagedLibraryProvider, string> = {
  'google-drive': 'Google Drive', ftp: 'FTP / SFTP',
};

export type ManagedLibrarySourceState = {
  supported: boolean;
  connected: boolean;
  label?: string;
  count: number;
  skippedUnavailable?: number;
};
export type ManagedLibraryStatus = {
  sources: Record<ManagedLibraryProvider, ManagedLibrarySourceState>;
  availableVersionIds: string[];
};
export const INITIAL_MANAGED_LIBRARY_STATUS: ManagedLibraryStatus = {
  sources: {
    'google-drive': { supported: false, connected: false, count: 0 },
    ftp: { supported: false, connected: false, count: 0 },
  },
  availableVersionIds: [],
};

export type ManagedLibraryBridge = {
  status(): Promise<ManagedLibraryStatus>;
  chooseDriveFolder(): Promise<ManagedLibraryStatus>;
  connectTransfer(input: RemoteTransferConnection): Promise<ManagedLibraryStatus>;
  refresh(provider: ManagedLibraryProvider): Promise<ManagedLibraryStatus>;
  disconnect(provider: ManagedLibraryProvider): Promise<ManagedLibraryStatus>;
  clearTransferCache(): Promise<ManagedLibraryStatus>;
  subscribe(callback: (status: ManagedLibraryStatus) => void): () => void;
};
