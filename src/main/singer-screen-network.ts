import { execFile } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

/** Address scope limits the portable default; Windows also requires a Private NIC profile. */
export function isPrivateSingerScreenIPv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 ||
    a === 169 && b === 254 || a === 100 && b >= 64 && b <= 127;
}

/** Use the host's existing network names, with the local DNS name first. */
export function singerScreenHostnameCandidates(computerName: string): string[] {
  const name = computerName.toLowerCase().replace(/\.$/, '');
  if (name.length > 253 || isIP(name) || name === 'localhost' || name.endsWith('.localhost') ||
      !name.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))) return [];
  return name.includes('.') ? [name] : [name + '.local', name];
}

export async function resolveSingerScreenHostname(names: readonly string[], addresses: readonly string[],
  resolve: (name: string) => Promise<string[]> = async name => (await lookup(name, { family: 4, all: true })).map(item => item.address),
): Promise<string | undefined> {
  if (names.length === 0 || addresses.length === 0) return undefined;
  const approved = new Set(addresses);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<string[]>(done => { timer = setTimeout(() => done([]), 900); });
  try {
    const candidates = await Promise.all(names.map(name => Promise.race([Promise.resolve().then(() => resolve(name)).catch(() => []), deadline])));
    return names.find((_name, index) => candidates[index].length > 0 && candidates[index].every(address => approved.has(address)));
  } finally {
    clearTimeout(timer);
  }
}

// Fixed read-only command. Never interpolate settings, interface names or other user input.
const WINDOWS_PRIVATE_ADDRESSES = "$ErrorActionPreference='Stop'; $indexes=@(Get-NetConnectionProfile -ErrorAction Stop | Where-Object { $_.NetworkCategory -eq 'Private' } | Select-Object -ExpandProperty InterfaceIndex); @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object { $_.InterfaceIndex -in $indexes -and $_.AddressState -eq 'Preferred' } | Select-Object -ExpandProperty IPAddress) | ConvertTo-Json -Compress";
function windowsPrivateAddresses(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PRIVATE_ADDRESSES],
      { windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout) => {
        if (error) { reject(error); return; }
        try {
          const result: unknown = stdout.trim() ? JSON.parse(stdout.replace(/^\uFEFF/, '')) : [];
          const values = Array.isArray(result) ? result : [result];
          if (!values.every(value => typeof value === 'string')) throw new Error('Invalid network profile response.');
          resolve(values as string[]);
        } catch { reject(new Error('Private network profiles could not be read.')); }
      });
  });
}

export type SingerScreenNetworkDiscoveryOptions = {
  platform?: string;
  interfaces?: typeof networkInterfaces;
  readWindowsAddresses?: () => Promise<string[]>;
};

/** A failed profile check fails closed to loopback (which the listener adds itself). */
export async function discoverSingerScreenAddresses(options: SingerScreenNetworkDiscoveryOptions = {}): Promise<string[]> {
  const candidates = [...new Set(Object.values((options.interfaces ?? networkInterfaces)()).flat()
    .filter(item => item && !item.internal && item.family === 'IPv4' && isPrivateSingerScreenIPv4(item.address))
    .map(item => item!.address))].sort();
  if ((options.platform ?? process.platform) !== 'win32' || candidates.length === 0) return candidates;
  try {
    const approved = new Set(await (options.readWindowsAddresses ?? windowsPrivateAddresses)());
    return candidates.filter(address => approved.has(address));
  } catch { return []; }
}
