import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAccountStatusPayload } from '../../src/services/accountStatusService.js';

const user = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Driver One',
  email: 'driver@example.com',
  account_type: 'password',
  account_status: 'ACTIVE',
  created_at: '2026-12-01T10:00:00.000Z',
  total_xp: 725,
  total_points: 94,
  current_level: 4,
  verified_trip_count: 31,
};

test('returns the signed-in identity and active website link without exposing the website subject', () => {
  const checkedAt = new Date('2026-12-05T12:00:00.000Z');
  const result = buildAccountStatusPayload(user, {
    linked_at: '2026-12-04T09:30:00.000Z',
    imported_vehicle_count: '2',
  }, checkedAt);

  assert.deepEqual(result, {
    account: {
      id: user.id,
      name: 'Driver One',
      email: 'driver@example.com',
      accountType: 'PASSWORD',
      status: 'ACTIVE',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    progression: {
      totalXp: 725,
      rewardPoints: 94,
      currentLevel: 4,
      verifiedTripCount: 31,
    },
    website: {
      linked: true,
      linkedAt: '2026-12-04T09:30:00.000Z',
      importedVehicleCount: 2,
    },
    checkedAt: '2026-12-05T12:00:00.000Z',
  });
  assert.equal('supabaseUserId' in result.website, false);
});

test('reports an unlinked account without inventing a website identity', () => {
  const result = buildAccountStatusPayload(user, null);
  assert.equal(result.website.linked, false);
  assert.equal(result.website.linkedAt, null);
  assert.equal(result.website.importedVehicleCount, 0);
});

test('does not expose synthetic guest emails', () => {
  const result = buildAccountStatusPayload({
    ...user,
    email: 'device-id@credisafe.local',
    account_type: 'guest',
  }, null);

  assert.equal(result.account.accountType, 'GUEST');
  assert.equal(result.account.email, null);
});
