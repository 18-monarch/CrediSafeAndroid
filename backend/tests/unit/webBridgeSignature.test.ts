import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebBridgeSignature, verifyWebBridgeSignature } from '../../src/services/webBridgeSignature.js';

const secret = 'test-secret-with-at-least-thirty-two-characters';
const body = {
  profile: { fullName: 'Example Driver', city: 'Vadodara' },
  vehicles: [{ id: '10000000-0000-4000-8000-000000000001', registrationNumber: 'GJ01AB1234', makeModel: 'Example Car', vehicleType: 'car', isPrimary: true }],
};

test('web bridge signature verifies exact subject, nonce and payload', () => {
  const timestamp = String(Math.floor(1_800_000_000_000 / 1000));
  const subject = '20000000-0000-4000-8000-000000000001';
  const nonce = '30000000-0000-4000-8000-000000000001';
  const signature = createWebBridgeSignature({ secret, subject, timestamp, nonce, body });
  assert.equal(verifyWebBridgeSignature({ secret, subject, timestamp, nonce, body, signature, nowMs: 1_800_000_000_000 }), true);
});

test('web bridge rejects expired timestamps and altered payloads', () => {
  const timestamp = '1800000000';
  const subject = '20000000-0000-4000-8000-000000000001';
  const nonce = '30000000-0000-4000-8000-000000000001';
  const signature = createWebBridgeSignature({ secret, subject, timestamp, nonce, body });
  assert.equal(verifyWebBridgeSignature({ secret, subject, timestamp, nonce, body, signature, nowMs: 1_800_000_000_000 + 6 * 60 * 1000 }), false);
  assert.equal(verifyWebBridgeSignature({ secret, subject, timestamp, nonce, body: { ...body, profile: { fullName: 'Tampered', city: 'Vadodara' } }, signature, nowMs: 1_800_000_000_000 }), false);
});
