import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthError, mobileTokenAudience, normalizeMobilePlatform, sessionPlatformMatchesToken } from '../../src/auth/authService.js';
import { assertLiveTripWriterMatches, LiveTripAccessError } from '../../src/services/tripPlatformGuard.js';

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

test('live stream updates stay bound to the original owner and platform', () => {
  assert.doesNotThrow(() => assertLiveTripWriterMatches(undefined, 'user-1', 'IOS'));
  assert.doesNotThrow(() => assertLiveTripWriterMatches(
    { userId: 'user-1', platform: 'IOS' },
    'user-1',
    'IOS',
  ));
  assert.throws(
    () => assertLiveTripWriterMatches(
      { userId: 'user-1', platform: 'ANDROID' },
      'user-1',
      'IOS',
    ),
    (error: unknown) => error instanceof LiveTripAccessError && error.status === 409,
  );
  assert.throws(
    () => assertLiveTripWriterMatches(
      { userId: 'other-user', platform: 'IOS' },
      'user-1',
      'IOS',
    ),
    (error: unknown) => error instanceof LiveTripAccessError && error.status === 404,
  );
});

test('legacy Android and new iOS sessions use compatible distinct JWT audiences', () => {
  assert.equal(mobileTokenAudience('ANDROID'), 'credisafe-android');
  assert.equal(mobileTokenAudience('IOS'), 'credisafe-mobile');
});
