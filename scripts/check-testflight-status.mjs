import { createPrivateKey } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { iosAppId } from './ios-release-targets.mjs';
import { readAppStoreConnect } from './provision-testflight.mjs';

const resourceId = /^[A-Za-z0-9-]{1,72}$/;
const versionPattern = /^[0-9]{1,4}(?:\.[0-9]{1,4}){1,2}$/;
const internalStates = ['PROCESSING', 'PROCESSING_EXCEPTION', 'MISSING_EXPORT_COMPLIANCE',
  'READY_FOR_BETA_TESTING', 'IN_BETA_TESTING', 'EXPIRED', 'IN_EXPORT_COMPLIANCE_REVIEW'];
const processingStates = ['PROCESSING', 'FAILED', 'INVALID', 'VALID'];
const buildAudiences = ['INTERNAL_ONLY', 'APP_STORE_ELIGIBLE'];

function resourceList(response, type) {
  if (!Array.isArray(response?.data) || !response.data.every(item =>
    item?.type === type && typeof item.id === 'string' && resourceId.test(item.id))) {
    throw new Error('Unexpected Apple resource list.');
  }
  return response.data;
}

export async function readTestFlightStatus({ version, build, auth, fetcher }) {
  if (!versionPattern.test(version) || !/^[1-9][0-9]{0,3}$/.test(build)) {
    throw new Error('Expected a marketing version and a positive 1–4 digit build number.');
  }
  const request = path => readAppStoreConnect(path, auth, fetcher);
  const apps = resourceList(await request('/v1/apps?filter[bundleId]=' + iosAppId + '&fields[apps]=bundleId&limit=2'), 'apps');
  if (apps.length !== 1 || apps[0].attributes?.bundleId !== iosAppId) {
    throw new Error('The Apple account did not return one exact KaraBooth app.');
  }
  const buildResponse = await request(
    '/v1/builds?filter[app]=' + apps[0].id + '&filter[version]=' + build +
    '&filter[preReleaseVersion.version]=' + version + '&filter[preReleaseVersion.platform]=IOS' +
    '&fields[builds]=version,processingState,expired,expirationDate,minOsVersion,buildAudienceType,usesNonExemptEncryption,buildBetaDetail' +
    '&include=buildBetaDetail&fields[buildBetaDetails]=internalBuildState&limit=2'
  );
  const builds = resourceList(buildResponse, 'builds');
  if (!builds.length) return { version, build, found: false };
  if (builds.length !== 1 || builds[0].attributes?.version !== build) {
    throw new Error('Apple did not return one exact build.');
  }
  const { attributes, id, relationships } = builds[0];
  const betaDetail = relationships?.buildBetaDetail?.data;
  const detail = Array.isArray(buildResponse.included) ? buildResponse.included.find(item =>
    item?.type === 'buildBetaDetails' && item.id === betaDetail?.id) : null;
  const internalState = detail?.attributes?.internalBuildState;
  const expiration = typeof attributes.expirationDate === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(attributes.expirationDate)
    ? Date.parse(attributes.expirationDate) : NaN;
  // Public Actions logs receive only allowlisted statuses, versions, dates and counts.
  const report = {
    version, build, found: true,
    processingState: processingStates.includes(attributes.processingState) ? attributes.processingState : null,
    internalState: internalStates.includes(internalState) ? internalState : null,
    buildAudience: buildAudiences.includes(attributes.buildAudienceType) ? attributes.buildAudienceType : null,
    expired: typeof attributes.expired === 'boolean' ? attributes.expired : null,
    expiresAt: Number.isFinite(expiration) ? new Date(expiration).toISOString() : null,
    minimumIos: versionPattern.test(attributes.minOsVersion ?? '') ? attributes.minOsVersion : null,
    usesNonExemptEncryption: typeof attributes.usesNonExemptEncryption === 'boolean'
      ? attributes.usesNonExemptEncryption : null,
    internalGroupCount: null,
  };
  try {
    const response = await request('/v1/betaGroups?filter[app]=' + apps[0].id +
      '&filter[builds]=' + id + '&filter[isInternalGroup]=true&fields[betaGroups]=isInternalGroup&limit=100');
    const groups = resourceList(response, 'betaGroups');
    if (groups.every(group => group.attributes?.isInternalGroup === true)) {
      const total = response.meta?.paging?.total;
      if (Number.isSafeInteger(total) && total >= groups.length) report.internalGroupCount = total;
      else if (!response.links?.next) report.internalGroupCount = groups.length;
    }
  } catch {
    // A group permission or service failure still leaves the build status useful.
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { ASC_PRIVATE_KEY, ASC_KEY_ID, ASC_ISSUER_ID, TPV_TESTFLIGHT_VERSION, TPV_TESTFLIGHT_BUILD_NUMBER } = process.env;
    if (!ASC_PRIVATE_KEY || ASC_PRIVATE_KEY.length > 4096 || !/^[A-Z0-9]{10}$/.test(ASC_KEY_ID ?? '') ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ASC_ISSUER_ID ?? '')) {
      throw new Error('Missing or invalid Apple Team API credentials.');
    }
    const key = createPrivateKey(ASC_PRIVATE_KEY);
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('Invalid Apple Team API key.');
    }
    const report = await readTestFlightStatus({
      version: TPV_TESTFLIGHT_VERSION, build: TPV_TESTFLIGHT_BUILD_NUMBER,
      auth: { key, keyId: ASC_KEY_ID, issuerId: ASC_ISSUER_ID }
    });
    console.log('TestFlight status ' + JSON.stringify(report));
    if (process.env.GITHUB_STEP_SUMMARY) {
      await appendFile(process.env.GITHUB_STEP_SUMMARY, '## TestFlight build status\n\n' +
        '\x60\x60\x60json\n' + JSON.stringify(report, null, 2) + '\n\x60\x60\x60\n');
    }
  } catch {
    console.error('TestFlight status check failed. Verify the workflow inputs, protected Apple credentials and App Store Connect API access.');
    process.exitCode = 1;
  }
}
