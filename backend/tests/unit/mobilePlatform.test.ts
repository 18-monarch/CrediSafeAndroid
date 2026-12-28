import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthError, normalizeMobilePlatform } from '../../src/auth/authService.js';

test('legacy clients without a platform remain Android', () => {
  assert.equal(normalizeMobilePlatform(undefined), 'ANDROID');
  assert.equal(normalizeMobilePlatform(null), 'ANDROID');
  assert.equal(normalizeMobilePlatform(''), 'ANDROID');
});

test('iOS platform is normalized and accepted', () => {
  assert.equal(normalizeMobilePlatform('IOS'), 'IOS');
  assert.equal(normalizeMobilePlatform('ios'), 'IOS');
});

test('unknown platforms are rejected rather than silently trusted', () => {
  assert.throws(
    () => normalizeMobilePlatform('WEB'),
    (error: unknown) => error instanceof AuthError &&
      error.status === 400 &&
      error.code === 'invalid_platform',
  );
});
