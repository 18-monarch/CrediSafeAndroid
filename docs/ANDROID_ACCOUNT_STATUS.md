# Android account and website connection status

## Purpose

Make account ownership and synchronization understandable inside the Android app without changing the existing identity providers or account-link security model.

## Identity source

- Android signs in to the CrediSafe API using its existing email/password or guest session.
- The API authenticates the bearer token and derives the account ID from the verified token.
- The API reads the matching users row and the single active web_account_links row for that Android account.
- The Android client never supplies an arbitrary user ID to this endpoint and never receives the Supabase subject ID.
- Matching email addresses are not evidence of a link. Only an active bridge row means the website is connected.

## Read-only endpoint

`GET /v1/account/me`

Requires the normal Android bearer session. Responses are private and non-cacheable. It returns only:
- Account ID, display name, non-synthetic email, account type, account status and creation time.
- Whether an active website account link exists, the link time and imported website-vehicle count.
- The server check timestamp.

It does not return passwords, password hashes, refresh/access tokens, Supabase subject IDs, raw telemetry, trips or another account's data.

## Android Profile display

- Current account identity and copyable canonical account ID.
- Session status only after a successful authenticated API response.
- Website state only after a successful server response.
- Link timestamp and imported website-vehicle count when linked.
- Pending eligible trip-upload count from the local database.
- Last successful account-status check.
- Opens the existing secure web linking page at `https://credi-safe.vercel.app/app/link`.

An API/network failure is displayed as **Unable to verify**. It is never translated to **Website not linked**, because the app cannot infer the actual state while offline.

## Acceptance checks

1. Valid signed-in Android account returns its own identity and link state.
2. A linked account reports active and its link metadata.
3. An unlinked account reports unlinked only after a successful response.
4. Invalid, expired or revoked Android sessions cannot read the endpoint.
5. User-controlled request parameters cannot change the account being queried.
6. Guest accounts do not expose synthetic `@credisafe.local` addresses.
7. Website subject UUID, passwords and tokens are not returned to Android.
8. Network failure renders an unknown/unverified state.
9. Pending upload count is scoped to the current Android user.
10. Existing trip capture, WorkManager retry and server-authoritative XP paths remain unchanged.
