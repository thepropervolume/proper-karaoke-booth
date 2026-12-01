import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LocalShowPresenceConsent } from '../../src/main/local-show-presence-consent';

function profile(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-local-show-consent-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'local-show-presence-consent.json');
  return { directory, path, consent: new LocalShowPresenceConsent(path) };
}

test('a legacy profile defaults to off without changing imported or existing settings', context => {
  const { directory, path, consent } = profile(context);
  const settings = join(directory, 'settings.json');
  writeFileSync(settings, '{"localShowPresence":true}');
  assert.equal(consent.get(), false);
  assert.equal(existsSync(path), false);
  assert.equal(readFileSync(settings, 'utf8'), '{"localShowPresence":true}');
});

test('a second instance restores only the deliberate choice from the device-local record', context => {
  const { path, consent } = profile(context);
  assert.equal(consent.set(true), true);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { version: 1, enabled: true });
  if (process.getuid) assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(new LocalShowPresenceConsent(path).get(), true);
  assert.equal(consent.set(false), false);
  assert.equal(new LocalShowPresenceConsent(path).get(), false);
});

test('invalid persisted values fail closed and a new deliberate choice repairs corrupt JSON', context => {
  const { path, consent } = profile(context);
  for (const invalid of ['{', 'true', '{}', '{"version":1,"enabled":"true"}', '{"version":1,"enabled":1}',
    '{"version":2,"enabled":true}', '{"version":1,"enabled":true,"unexpected":false}', ' '.repeat(257)]) {
    writeFileSync(path, invalid, { mode: 0o600 });
    assert.equal(consent.get(), false, invalid);
  }
  assert.equal(consent.set(true), true);
  assert.equal(consent.get(), true);
  assert.throws(() => consent.set('false' as never), { message: 'Local show reporting consent must be true or false.' });
  assert.equal(readFileSync(path, 'utf8'), '{"version":1,"enabled":true}\n');
});

test('failed publication reports only a sanitized error and cleans up the staged write', context => {
  const { directory, path, consent } = profile(context);
  mkdirSync(path);
  assert.throws(() => consent.set(true), { message: 'Could not save local show reporting consent.' });
  assert.equal(consent.get(), false);
  assert.deepEqual(readdirSync(directory), ['local-show-presence-consent.json']);
  assert.equal(statSync(path).isDirectory(), true);
});

test('POSIX refuses shared or linked data as consent', { skip: process.platform === 'win32' }, context => {
  const { directory, path, consent } = profile(context);
  consent.set(true);
  chmodSync(directory, 0o777);
  try {
    assert.equal(consent.get(), false);
    assert.throws(() => consent.set(false), { message: 'Could not save local show reporting consent.' });
  } finally { chmodSync(directory, 0o700); }
  assert.equal(new LocalShowPresenceConsent(path).get(), true);

  chmodSync(path, 0o644);
  assert.equal(consent.get(), false);
  rmSync(path);
  const target = join(directory, 'other.json');
  writeFileSync(target, '{"version":1,"enabled":true}', { mode: 0o600 });
  symlinkSync(target, path);
  assert.equal(consent.get(), false);
  assert.equal(consent.set(false), false);
  assert.equal(readFileSync(target, 'utf8'), '{"version":1,"enabled":true}');
});
