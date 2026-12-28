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

export function isActiveAdminMembership(status: unknown): boolean {
  return status === 'ACTIVE';
}

/** Suspended users may still submit a signed, authenticated account deletion request. */
export function isAccountDeletionRequest(method: unknown, path: unknown): boolean {
  const pathname = String(path ?? '').split('?')[0];
  return String(method ?? '').toUpperCase() === 'POST' &&
    pathname === '/account/delete';
}
