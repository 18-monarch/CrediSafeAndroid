import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeAndroidVehicle, websiteVehicleExternalId } from '../../src/services/vehicleService.js';

const id = '20000000-0000-4000-8000-000000000001';
const userId = '30000000-0000-4000-8000-000000000001';

test('normalizes a vehicle with registration and primary state', () => {
  assert.deepEqual(normalizeAndroidVehicle({
    id, make: 'Honda', model: 'Activa', registrationNumber: 'gj06ab1234',
    vehicleType: 'scooter', isPrimary: true,
  }), {
    id, make: 'Honda', model: 'Activa', makeModel: 'Honda Activa',
    registrationNumber: 'GJ06AB1234', vehicleType: 'scooter', isPrimary: true,
  });
});

test('supports legacy local vehicles without registration numbers', () => {
  const vehicle = normalizeAndroidVehicle({ id, make: 'Honda', model: 'Shine' });
  assert.equal(vehicle?.registrationNumber, null);
  assert.equal(vehicle?.vehicleType, 'other');
  assert.equal(vehicle?.isPrimary, false);
});

test('rejects malformed identities, registration numbers and vehicle types', () => {
  assert.equal(normalizeAndroidVehicle({ id: 'not-a-uuid', make: 'Honda', model: 'City' }), null);
  assert.equal(normalizeAndroidVehicle({ id, make: 'Honda', model: 'City', registrationNumber: '!!' }), null);
  assert.equal(normalizeAndroidVehicle({ id, make: 'Honda', model: 'City', vehicleType: 'truck' }), null);
});

test('website vehicle external IDs are stable and scoped to the account', () => {
  assert.equal(websiteVehicleExternalId(userId, 'gj06ab1234'), websiteVehicleExternalId(userId, ' GJ06AB1234 '));
  assert.notEqual(websiteVehicleExternalId(userId, 'GJ06AB1234'), websiteVehicleExternalId(id, 'GJ06AB1234'));
});
