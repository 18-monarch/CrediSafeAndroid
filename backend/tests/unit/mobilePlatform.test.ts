import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthError, normalizeMobilePlatform, sessionPlatformMatchesToken } from '../../src/auth/authService.js';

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

test('signed token platform must match the durable refresh session', () => {
  assert.equal(sessionPlatformMatchesToken('ANDROID', 'ANDROID'), true);
  assert.equal(sessionPlatformMatchesToken('IOS', 'IOS'), true);
  assert.equal(sessionPlatformMatchesToken(undefined, 'ANDROID'), true);
  assert.equal(sessionPlatformMatchesToken('IOS', 'ANDROID'), false);
  assert.equal(sessionPlatformMatchesToken('ANDROID', 'IOS'), false);
  assert.equal(sessionPlatformMatchesToken('WEB', 'ANDROID'), false);
});
