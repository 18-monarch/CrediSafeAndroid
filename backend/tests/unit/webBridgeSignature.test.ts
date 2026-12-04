import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createWebBridgeSignature,
  createWebRequestSignature,
  verifyWebBridgeSignature,
  verifyWebRequestSignature,
} from '../../src/services/webBridgeSignature.js';

const secret = 'test-secret-with-at-least-thirty-two-characters';
const body = {
  profile: { fullName: 'Example Driver', city: 'Vadodara' },
  vehicles: [{ id: '10000000-0000-4000-8000-000000000001', registrationNumber: 'GJ01AB1234', makeModel: 'Example Car', vehicleType: 'car', isPrimary: true }],
};
const subject = '20000000-0000-4000-8000-000000000001';
const nonce = '30000000-0000-4000-8000-000000000001';
const now = 1_800_000_000_000;
const timestamp = String(Math.floor(now / 1000));

test('initial account-link proof verifies the subject, nonce and import payload', () => {
  const signature = createWebBridgeSignature({ secret, subject, timestamp, nonce, body });
  assert.equal(verifyWebBridgeSignature({ secret, subject, timestamp, nonce, body, signature, nowMs: now }), true);
});

test('server-to-server account reads and writes are bound to method and path', () => {
  const method = 'PATCH';
  const path = '/v1/web/profile';
  const signature = createWebRequestSignature({ secret, subject, timestamp, nonce, method, path, body });
  assert.equal(verifyWebRequestSignature({ secret, subject, timestamp, nonce, method, path, body, signature, nowMs: now }), true);
  assert.equal(verifyWebRequestSignature({ secret, subject, timestamp, nonce, method: 'GET', path, body, signature, nowMs: now }), false);
  assert.equal(verifyWebRequestSignature({ secret, subject, timestamp, nonce, method, path: '/v1/web/vehicles', body, signature, nowMs: now }), false);
});

test('signed requests reject expiry, tampering, malformed paths and missing secrets', () => {
  const signature = createWebBridgeSignature({ secret, subject, timestamp, nonce, body });
  assert.equal(verifyWebBridgeSignature({ secret, subject, timestamp, nonce, body, signature, nowMs: now + 6 * 60 * 1000 }), false);
  assert.equal(verifyWebBridgeSignature({ secret, subject, timestamp, nonce, body: { ...body, profile: { fullName: 'Tampered', city: 'Vadodara' } }, signature, nowMs: now }), false);
  assert.equal(verifyWebRequestSignature({ secret, subject, timestamp, nonce, method: 'GET', path: 'https://evil.example/v1/web/me', body: {}, signature, nowMs: now }), false);
  assert.equal(verifyWebBridgeSignature({ secret: '', subject, timestamp, nonce, body, signature, nowMs: now }), false);
});
