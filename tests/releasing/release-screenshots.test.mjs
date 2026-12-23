import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import config from '../../electron-builder.config.mjs';
import { boothAppStream, parseScreenshotGallery, readScreenshotGallery, renderScreenshotGallery } from '../../scripts/release-screenshots.mjs';
import metadata from '../../package.json' with { type: 'json' };

test('the released Booth gallery matches its checked-in files and Debian metadata', async () => {
  const gallery = await readScreenshotGallery(join('docs', 'screenshots'), 'booth', metadata.version);
  const desktop = gallery.screenshots.filter(image => image.platform === 'desktop');
  assert.ok(desktop.some(image => image.theme === 'day'));
  assert.ok(desktop.some(image => image.theme === 'night'));
  const xml = boothAppStream(gallery, config);
  assert.equal((xml.match(/<screenshot[ >]/g) ?? []).length, desktop.length);
  assert.ok(xml.includes('<launchable type="desktop-id">proper-karaoke-booth.desktop</launchable>'));
  assert.ok(!xml.includes('android'));
  const betaXml = boothAppStream(gallery, config, true);
  assert.ok(desktop.every(image => betaXml.includes('/booth/beta/screenshots/' + metadata.version + '/' + image.file)));
  assert.ok(!betaXml.includes('/booth/screenshots/'));
});

test('screenshot gallery rejects a different release and unsafe names, and escapes captions', async () => {
  const gallery = await readScreenshotGallery(join('docs', 'screenshots'), 'booth', metadata.version);
  assert.throws(() => parseScreenshotGallery(gallery, 'booth', metadata.version, 'b'.repeat(40)));
  assert.throws(() => parseScreenshotGallery({ ...gallery, screenshots: [{ ...gallery.screenshots[0], file: '../photo.png' }] }, 'booth', metadata.version));
  const image = { ...gallery.screenshots[0], caption: '<Sample> & screen', alt: 'Preview of "KaraBooth"' };
  const html = renderScreenshotGallery({ ...gallery, screenshots: [image] });
  assert.ok(html.includes('&lt;Sample&gt; &amp; screen'));
  assert.ok(html.includes('Preview of &quot;KaraBooth&quot;'));
  assert.ok(html.includes('/booth/screenshots/' + metadata.version + '/' + image.file));
  assert.ok(renderScreenshotGallery({ ...gallery, screenshots: [image] }, true).includes('/booth/beta/screenshots/' + metadata.version + '/' + image.file));
  assert.equal(renderScreenshotGallery(null), '');
});
