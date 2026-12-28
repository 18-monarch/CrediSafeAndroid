import bcrypt from 'bcryptjs';
import db from '../db/knex.js';
import { endLiveTrip } from '../sync/liveStore.js';

export class AccountDeletionError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AccountDeletionError';
  }
}

export function validateAccountDeletionConfirmation(value: unknown): void {
  if (value !== 'DELETE') {
    throw new AccountDeletionError(
      422,
      'account_deletion_confirmation_required',
      'Type DELETE to confirm permanent account deletion.',
    );
  }
}

export async function deleteAccount(
  userId: string,
  confirmation: unknown,
  password?: unknown,
) {
  validateAccountDeletionConfirmation(confirmation);

  if (!userId) {
    throw new AccountDeletionError(401, 'unauthorized', 'Sign in again before deleting this account.');
  }

  const result = await db.transaction(async trx => {
    const account = await trx('users')
      .select('id', 'password_hash', 'account_type', 'account_status')
      .where({ id: userId })
      .forUpdate()
      .first();

    if (!account) {
      throw new AccountDeletionError(404, 'account_not_found', 'This account no longer exists.');
    }
    if (account.account_status === 'SUSPENDED') {
      throw new AccountDeletionError(403, 'account_suspended', 'Contact CrediSafe support to delete a suspended account.');
    }

    // Never allow self-service deletion to remove the last administrative
    // control plane account. Transfer/revoke the role through the admin process.
    const adminMembership = await trx('admin_members')
      .select('role', 'status')
      .where({ user_id: userId })
      .first();
    if (adminMembership?.status === 'ACTIVE') {
      throw new AccountDeletionError(
        409,
        'admin_account_deletion_blocked',
        'An active CrediSafe administrator cannot delete their account until the administrative role is transferred.',
      );
    }

    if (account.password_hash) {
      if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
        throw new AccountDeletionError(
          422,
          'password_confirmation_required',
          'Enter your account password to confirm deletion.',
        );
      }
      const valid = await bcrypt.compare(password, account.password_hash);
      if (!valid) {
        throw new AccountDeletionError(401, 'invalid_credentials', 'The password is incorrect.');
      }
    }

    const tripRows = await trx('trips')
      .select('id')
      .where({ user_id: userId })
      .forUpdate();
    const tripIds = tripRows.map((row: { id: string }) => row.id);

    const accountLinks = await trx('web_account_links')
      .select('supabase_user_id')
      .where({ android_user_id: userId });
    const linkedWebsiteUserIds = accountLinks.map((row: { supabase_user_id: string }) => row.supabase_user_id);

    // Website login is a separate identity provider. Remove the association
    // and pending bridge nonces, but do not pretend to delete the external
    // website identity (that requires its own authenticated deletion flow).
    if (linkedWebsiteUserIds.length > 0) {
      await trx('web_link_nonces')
        .whereIn('supabase_user_id', linkedWebsiteUserIds)
        .del();
    }
    await trx('web_link_nonces').where({ android_user_id: userId }).del();
    await trx('web_account_links').where({ android_user_id: userId }).del();

    // These tables intentionally do not cascade from users/trips. Delete them
    // before parent rows so account removal is atomic and leaves no orphan data.
    await trx('sync_audit').whereIn('trip_id', tripIds).del();
    await trx('xp_ledger').where({ user_id: userId }).del();
    await trx('reward_ledger').where({ user_id: userId }).del();

    if (tripIds.length > 0) {
      await trx('trips').where({ user_id: userId }).del();
    }
    await trx('vehicles').where({ user_id: userId }).del();

    // Revoked memberships are no longer privileged. Remove the stale row and
    // clear creator references from any remaining administrative records.
    await trx('admin_members').where({ user_id: userId, status: 'REVOKED' }).del();
    await trx('admin_members').where({ created_by: userId }).update({ created_by: null });

    // auth_refresh_sessions and android_app_status are deleted via their
    // declared ON DELETE CASCADE user foreign keys.
    const deleted = await trx('users').where({ id: userId }).del();
    if (deleted !== 1) {
      throw new Error('Account deletion did not remove exactly one account row.');
    }

    return {
      tripIds,
      linkedWebsiteAccountRemains: linkedWebsiteUserIds.length > 0,
    };
  });

  // In-memory streams are not part of the database transaction. Clear them
  // only after the authoritative account/trip deletion has committed.
  for (const tripId of result.tripIds) endLiveTrip(tripId);

  return {
    deleted: true,
    deletedJourneyCount: result.tripIds.length,
    linkedWebsiteAccountRemains: result.linkedWebsiteAccountRemains,
    message: result.linkedWebsiteAccountRemains
      ? 'Your CrediSafe mobile account and linked data were deleted. Your separate CrediSafe website account remains and must be deleted separately.'
      : 'Your CrediSafe mobile account and its associated server data were deleted.',
  };
}
