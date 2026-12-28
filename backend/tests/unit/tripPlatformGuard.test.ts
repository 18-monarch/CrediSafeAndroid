import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertTripPlatformMatchesSession,
  TripPlatformConflictError,
} from '../../src/services/tripPlatformGuard.js';

test('legacy journey provenance defaults to Android', () => {
  assert.doesNotThrow(() => assertTripPlatformMatchesSession(undefined, 'ANDROID'));
  assert.doesNotThrow(() => assertTripPlatformMatchesSession('ANDROID', 'ANDROID'));
});

test('a session can write only to journeys from its own platform', () => {
  assert.doesNotThrow(() => assertTripPlatformMatchesSession('IOS', 'IOS'));
  assert.throws(
    () => assertTripPlatformMatchesSession('IOS', 'ANDROID'),
    (error: unknown) => error instanceof TripPlatformConflictError && error.status === 409,
  );
  assert.throws(
    () => assertTripPlatformMatchesSession('ANDROID', 'IOS'),
    (error: unknown) => error instanceof TripPlatformConflictError && error.code === 'trip_platform_conflict',
  );
});

test('unknown persisted platform values fail closed', () => {
  assert.throws(
    () => assertTripPlatformMatchesSession('WEB', 'ANDROID'),
    TripPlatformConflictError,
  );
});
