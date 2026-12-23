import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { releaseVersion, sha256 } from './release-artifacts.mjs';

export const screenshotManifest = 'screenshots.json';
const legacyAnnualSummaryScreenshot = 'screenshot-booth-mobile-web-karaoke-wrapped-f76a93b416b4.png';
const applicationInputs = ['src', 'assets', 'mobile', 'vendor', 'package.json', 'package-lock.json', 'index.html',
  'vite.config.mts', 'vite.mobile.config.mts', 'electron-builder.config.mjs', 'scripts/build-electron.mjs', 'scripts/build-mobile.mjs'];
const platformNames = { desktop: 'Desktop', android: 'Android', ios: 'iOS', 'mobile-web': 'Mobile web' };
export const xmlText = value => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[character]);

export function screenshotPath(product, version, beta = false) {
  assert.ok(['booth', 'studio'].includes(product));
  assert.ok(typeof beta === 'boolean' && (!beta || product === 'booth'), 'Unknown screenshot release channel.');
  return '/' + product + (beta ? '/beta' : '') + '/screenshots/' + releaseVersion(version) + '/';
}

// The original 1.1.0 image remains in the verified gallery and stored assets.
export function isDisplayedScreenshot(gallery, file, beta = false) {
  return !(gallery.product === 'booth' && gallery.version === '1.1.0' && !beta && file === legacyAnnualSummaryScreenshot);
}

export function screenshotSourceTree(repo, revision = 'HEAD') {
  assert.match(revision, /^(?:HEAD|[a-f0-9]{40})$/);
  const entries = execFileSync('git', ['ls-tree', '-r', '-z', revision, '--', ...applicationInputs], { cwd: repo });
  assert.ok(entries.length, 'The screenshot source tree could not be read.');
  return createHash('sha256').update(entries).digest('hex');
}

export function parseScreenshotGallery(gallery, product, version, sourceCommit = gallery.sourceCommit) {
  screenshotPath(product, version);
  assert.equal(gallery.schemaVersion, 1);
  assert.equal(gallery.product, product);
  assert.equal(gallery.version, version);
  assert.match(gallery.sourceCommit, /^[a-f0-9]{40}$/);
  assert.equal(gallery.sourceCommit, sourceCommit);
  assert.ok(Array.isArray(gallery.screenshots) && gallery.screenshots.length > 0 && gallery.screenshots.length <= 24);
  const names = new Set();
  const validText = (value, max) => typeof value === 'string' && value === value.trim() &&
    value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
  for (const screenshot of gallery.screenshots) {
    assert.match(screenshot.file, new RegExp('^screenshot-' + product + '-[a-z0-9]+(?:-[a-z0-9]+)*\\.(?:png|jpg)$'));
    assert.ok(screenshot.file.length <= 100 && !names.has(screenshot.file));
    names.add(screenshot.file);
    assert.match(screenshot.platform, /^[a-z][a-z0-9-]{0,39}$/);
    assert.ok(validText(screenshot.alt, 240) && (screenshot.caption === undefined || validText(screenshot.caption, 120)));
    assert.match(screenshot.theme, /^[a-z][a-z0-9-]{0,23}$/);
    assert.ok([screenshot.width, screenshot.height].every(value => Number.isInteger(value) && value >= 320 && value <= 4096));
    assert.ok(Number.isInteger(screenshot.bytes) && screenshot.bytes > 0 && screenshot.bytes <= 8 * 1024 * 1024);
    assert.match(screenshot.sha256, /^[a-f0-9]{64}$/);
  }
  assert.ok(gallery.screenshots.reduce((total, image) => total + image.bytes, 0) <= 64 * 1024 * 1024);
  return gallery;
}

export async function readScreenshotGallery(directory, product, version, { optional = false, sourceCommit } = {}) {
  const path = join(directory, screenshotManifest);
  const info = await lstat(path).catch(error => {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return null;
  assert.ok(info.isFile() && info.size > 0 && info.size <= 64 * 1024, 'Invalid screenshot manifest file.');
  const gallery = parseScreenshotGallery(JSON.parse(await readFile(path, 'utf8')), product, version, sourceCommit);
  for (const screenshot of gallery.screenshots) {
    const image = join(directory, screenshot.file), imageInfo = await lstat(image);
    assert.ok(imageInfo.isFile() && imageInfo.size === screenshot.bytes, 'Invalid screenshot image file.');
    assert.equal(await sha256(image), screenshot.sha256, 'Screenshot checksum differs: ' + screenshot.file);
  }
  return gallery;
}

export function renderScreenshotGallery(gallery, beta = false) {
  if (!gallery) return '';
  const path = screenshotPath(gallery.product, gallery.version, beta);
  const figures = gallery.screenshots.map(image =>
    '<figure><a href="' + path + image.file + '"><img src="' + path + image.file +
    '" alt="' + xmlText(image.alt) + '" width="' + image.width + '" height="' + image.height +
    '" loading="lazy" decoding="async"></a><figcaption><strong>' + (Object.hasOwn(platformNames, image.platform) ?
      platformNames[image.platform] : xmlText(image.platform)) + '</strong> · ' +
    xmlText(image.caption ?? image.alt) + '</figcaption></figure>');
  return '<section class="card release-screenshots" aria-labelledby="screenshots-title"><h2 id="screenshots-title">Screenshots</h2><div>' +
    figures.join('\n') + '</div></section>';
}

export function boothAppStream(gallery, { appId, executableName }, beta = false) {
  const desktop = gallery.screenshots.filter(image => image.platform === 'desktop');
  assert.ok(desktop.length, 'AppStream needs desktop screenshots.');
  const assets = 'https://release.thepropervolume.com' + screenshotPath('booth', gallery.version, beta);
  const pictures = desktop.map((image, index) => [
    '    <screenshot' + (index === 0 ? ' type="default"' : '') + '>',
    '      <caption>' + xmlText(image.caption ?? image.alt) + '</caption>',
    '      <image type="source" width="' + image.width + '" height="' + image.height + '">' + assets + image.file + '</image>',
    '    </screenshot>',
  ].join('\n'));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<component type="desktop-application">',
    '  <id>' + xmlText(appId) + '</id>',
    '  <metadata_license>CC0-1.0</metadata_license>',
    '  <project_license>MPL-2.0</project_license>',
    '  <name>The Proper Volume Karaoke Booth</name>',
    '  <summary>Host karaoke and manage singer rotation</summary>',
    '  <developer id="com.thepropervolume"><name>The Proper Volume</name></developer>',
    '  <description><p>Find karaoke songs, manage the singer queue, and show lyrics on a separate singer display.</p></description>',
    '  <launchable type="desktop-id">' + xmlText(executableName) + '.desktop</launchable>',
    '  <url type="homepage">https://thepropervolume.com/</url>',
    '  <url type="bugtracker">https://github.com/thepropervolume/proper-karaoke-booth/issues</url>',
    '  <screenshots>',
    ...pictures,
    '  </screenshots>',
    '</component>',
    '',
  ].join('\n');
}
