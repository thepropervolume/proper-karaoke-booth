import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import { readTestFlightStatus } from '../../scripts/check-testflight-status.mjs';
import { iosAppId } from '../../scripts/ios-release-targets.mjs';

const { privateKey: key, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const auth = { key, keyId: 'TESTKEY123', issuerId: '00000000-0000-0000-0000-000000000001' };
const query = { version: '0.10.31', build: '35', auth };
const app = { type: 'apps', id: '123456', attributes: { bundleId: iosAppId } };

test('reports processing and export compliance separately using scoped GETs', async () => {
  const calls = [];
  const report = await readTestFlightStatus({
    ...query,
    fetcher: async (url, { method, headers, redirect }) => {
      calls.push(url.pathname);
      assert.equal(url.origin, 'https://api.appstoreconnect.apple.com');
      assert.equal(method, 'GET');
      assert.equal(redirect, 'error');
      const [head, claims, signature] = headers.Authorization.slice('Bearer '.length).split('.');
      assert.ok(verify('sha256', Buffer.from(head + '.' + claims),
        { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
      const payload = JSON.parse(Buffer.from(claims, 'base64url'));
      assert.deepEqual(payload.scope, ['GET ' + url.pathname + url.search]);
      assert.equal(payload.exp - payload.iat, 120);
      if (url.pathname === '/v1/apps') return Response.json({ data: [app] });
      if (url.pathname === '/v1/builds') {
        assert.equal(url.searchParams.get('filter[preReleaseVersion.version]'), query.version);
        assert.equal(url.searchParams.get('filter[preReleaseVersion.platform]'), 'IOS');
        assert.equal(url.searchParams.get('filter[version]'), query.build);
        return Response.json({
          data: [{ type: 'builds', id: 'the-build',
            attributes: { version: query.build, processingState: 'VALID', expired: false,
              expirationDate: '2027-03-02T12:30:00-05:00', minOsVersion: '15.0',
              buildAudienceType: 'INTERNAL_ONLY', usesNonExemptEncryption: null },
            relationships: { buildBetaDetail: { data: { type: 'buildBetaDetails', id: 'the-detail' } } } }],
          included: [{ type: 'buildBetaDetails', id: 'the-detail',
            attributes: { internalBuildState: 'MISSING_EXPORT_COMPLIANCE' } }],
        });
      }
      assert.equal(url.searchParams.get('filter[builds]'), 'the-build');
      assert.equal(url.searchParams.get('filter[isInternalGroup]'), 'true');
      return Response.json({ data: [] });
    },
  });
  assert.deepEqual(calls, ['/v1/apps', '/v1/builds', '/v1/betaGroups']);
  assert.deepEqual(report, { version: query.version, build: query.build, found: true,
    processingState: 'VALID', internalState: 'MISSING_EXPORT_COMPLIANCE', buildAudience: 'INTERNAL_ONLY',
    expired: false, expiresAt: '2027-03-02T17:30:00.000Z', minimumIos: '15.0',
    usesNonExemptEncryption: null, internalGroupCount: 0 });
});

test('an uploaded version that Apple has yet to expose returns a bounded missing result', async () => {
  const report = await readTestFlightStatus({
    ...query,
    fetcher: async url => Response.json({ data: url.pathname === '/v1/apps' ? [app] : [] }),
  });
  assert.deepEqual(report, { version: query.version, build: query.build, found: false });
});
