import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const montereyElectron = '43.9.2';
export const montereyMinimum = '12.0.0';
// Electron 43 receives upstream security fixes only through this support window.
export const montereyBuildsEnd = '2027-01-05T00:00:00Z';
export const montereyAvailable = (now = Date.now()) => now < Date.parse(montereyBuildsEnd);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(Number(montereyAvailable()));
}
