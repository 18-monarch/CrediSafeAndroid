export interface AccountStatusUser {
  id: string;
  name: string | null;
  email: string | null;
  account_type: string;
  account_status: string;
  created_at: Date | string | null;
}

export interface ActiveWebsiteLink {
  linked_at: Date | string;
  imported_vehicle_count: number | string | null;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Build the minimum account-status DTO needed by Android.
 * The Supabase subject (supabase_user_id) is deliberately omitted: Android only needs a boolean link state.
 */
export function buildAccountStatusPayload(
  account: AccountStatusUser,
  link: ActiveWebsiteLink | null,
  checkedAt: Date = new Date(),
) {
  const accountType = String(account.account_type || 'guest').toUpperCase();
  const rawEmail = account.email?.trim() || null;
  const email = accountType === 'GUEST' ||
    (rawEmail?.toLowerCase().endsWith('@credisafe.local') ?? false)
    ? null
    : rawEmail;
  const importedVehicleCount = link
    ? Math.max(0, Number(link.imported_vehicle_count ?? 0) || 0)
    : 0;

  return {
    account: {
      id: account.id,
      name: account.name?.trim() || null,
      email,
      accountType,
      status: String(account.account_status || 'ACTIVE').toUpperCase(),
      createdAt: toIso(account.created_at),
    },
    website: {
      linked: link !== null,
      linkedAt: link ? toIso(link.linked_at) : null,
      importedVehicleCount,
    },
    checkedAt: checkedAt.toISOString(),
  };
}
