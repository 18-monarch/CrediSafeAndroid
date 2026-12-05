import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAndroidAppStatus } from '../../src/services/androidAppStatus.js';

test('accepts a signed website beta app version', () => {
  assert.deepEqual(
    normalizeAndroidAppStatus({
      appVersion: '2.7.0-beta.4.6',
      versionCode: 34,
      distributionChannel: 'website-beta',
    }),
    {
      appVersion: '2.7.0-beta.4.6',
      versionCode: 34,
      distributionChannel: 'website-beta',
    },
  );
});

test('trims the app version before saving', () => {
  assert.equal(
    normalizeAndroidAppStatus({
      appVersion: ' 2.7.0-beta.4.6 ',
      versionCode: 34,
      distributionChannel: 'website-beta',
    })?.appVersion,
    '2.7.0-beta.4.6',
  );
});

test('rejects missing, malformed, or unsupported app status values', () => {
  assert.equal(normalizeAndroidAppStatus(null), null);
  assert.equal(normalizeAndroidAppStatus({ appVersion: '', versionCode: 34, distributionChannel: 'website-beta' }), null);
  assert.equal(normalizeAndroidAppStatus({ appVersion: '2.7.0 beta', versionCode: 34, distributionChannel: 'website-beta' }), null);
  assert.equal(normalizeAndroidAppStatus({ appVersion: '2.7.0', versionCode: 0, distributionChannel: 'website-beta' }), null);
  assert.equal(normalizeAndroidAppStatus({ appVersion: '2.7.0', versionCode: 34.2, distributionChannel: 'website-beta' }), null);
  assert.equal(normalizeAndroidAppStatus({ appVersion: '2.7.0', versionCode: 34, distributionChannel: 'unknown' }), null);
});
