import { build } from 'vite';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { mobileServiceWorker } from './mobile-service-worker.mjs';
import { productionDependencyNotices } from './production-notices.mjs';
await build({ configFile: 'vite.mobile.config.mts' });
const root = 'dist/mobile', assets = (await readdir(`${root}/assets`)).map(file => `assets/${file}`);
const notices = 'THIRD-PARTY-LICENSES.txt';
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const nativeNotices = [
  ['spotify-ios-auth-3.1.2-LICENSE', '46d6f3e3555d2bf4602ca9c5b07a85e086749e35507f4cc02f9f81ca45ba60dc',
    'SpotifyLogin 3.1.2 (Apache-2.0)', 'https://github.com/spotify/ios-auth/blob/1e92eb3ddd632a3ab3b2ed852057948f8ef05067/LICENSE'],
  ['spotify-android-auth-5.0.0-LICENSE', '60a2dd317bd001364724b9f3a09bde4dbe78a99cca1dd11fd378676bfa445a17',
    'Spotify Android Auth 5.0.0 (Apache-2.0)', 'https://github.com/spotify/android-auth/blob/eef9af9ffed5ed4e5ed63e2c162131c8da711bba/LICENSE'],
];
let bundledNotices = await productionDependencyNotices('.', lock);
for (const [file, sha256, name, source] of nativeNotices) {
  const license = (await readFile('assets/licenses/' + file, 'utf8')).replace(/\r\n/g, '\n');
  if (createHash('sha256').update(license).digest('hex') !== sha256) throw new Error('Native dependency license changed: ' + name);
  bundledNotices += `\n${'='.repeat(72)}\n${name}\n${source}\n\n${license}\n`;
}
await writeFile(root + '/' + notices, bundledNotices);
const shell = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', notices, ...assets];
const hash = createHash('sha256'); for (const file of shell.filter(f => f !== './')) hash.update(await readFile(`${root}/${file}`));
await writeFile(root + '/service-worker.js', mobileServiceWorker('tpv-mobile-' + hash.digest('hex').slice(0, 16), shell));
console.log('Mobile web build and shell-only offline cache generated.');
