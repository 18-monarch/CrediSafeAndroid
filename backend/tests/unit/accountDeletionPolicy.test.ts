import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AccountDeletionError,
  isActiveAdminMembership,
  validateAccountDeletionConfirmation,
} from '../../src/services/accountDeletionPolicy.js';

test('self-service deletion requires the exact DELETE confirmation', () => {
  assert.doesNotThrow(() => validateAccountDeletionConfirmation('DELETE'));
  for (const value of [undefined, null, '', 'delete', 'DELETE ', 'CONFIRM']) {
    assert.throws(
      () => validateAccountDeletionConfirmation(value),
      (error: unknown) => error instanceof AccountDeletionError &&
        error.status === 422 &&
        error.code === 'account_deletion_confirmation_required',
    );
  }
});

test('only active administrative memberships block self-service deletion', () => {
  assert.equal(isActiveAdminMembership('ACTIVE'), true);
  assert.equal(isActiveAdminMembership('REVOKED'), false);
  assert.equal(isActiveAdminMembership(undefined), false);
});
