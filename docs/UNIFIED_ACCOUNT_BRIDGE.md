# Unified CrediSafe Account Bridge

## Contract version 1

CrediSafe has one authoritative account and progression system: the Android API + Neon PostgreSQL. The website remains a separate client and continues to use Supabase Auth as its current sign-in provider during this transition. A verified mapping binds one Supabase subject to one Android user ID. The mapping is explicit and is never inferred from matching email addresses.

### Ownership and authority

| Domain | System of record |
|---|---|
| Android account ID, password authentication and sessions | Android API / Neon |
| Verified trips and telemetry decisions | Android API / Neon |
| XP and reward-point ledgers | Android API / Neon |
| Website authentication during transition | Supabase Auth |
| Website profile and vehicle data before linking | Supabase |
| Linked profile and vehicle data after import | Android API / Neon |
| Browser GPS preview | Current browser session only; never a verified trip |

The website server verifies the signed-in Supabase subject, asks the user to authenticate with an existing Android account (or explicitly create one), and sends a short-lived HMAC proof to the Android API. The Android API independently validates the Android JWT, proof freshness, nonce, subject and uniqueness constraints before writing the link.

The browser never receives the Android access or refresh token. Those tokens live only in a Secure, HttpOnly, SameSite=Lax website cookie and are refreshed server-side.

## Data contract

- Canonical account ID: Android `users.id` UUID.
- External website identity: Supabase `auth.users.id` UUID, stored only in `web_account_links`.
- One active Supabase subject maps to one Android account, and one Android account maps to at most one active Supabase subject.
- Linking never merges accounts based on email.
- Profile import is an explicit user action. Name and city may be blank; populated Android values are never overwritten, and only non-empty website values fill blank Android fields.
- Vehicle imports are idempotent by `(android_user_id, external_vehicle_id)`; imported vehicle entries remain `UNVERIFIED`.
- No historical trip, trip event, telemetry, XP ledger or reward ledger is copied or re-awarded.
- The website may display only `trips.status = 'VALIDATED'` and the authoritative Android account totals/ledgers.
- Browser GPS previews do not call the verified-trip API and do not create XP or rewards.

## Required deployment configuration

### Android API / Render

Set:
- `CREDISAFE_WEB_LINK_SECRET`: random secret with at least 32 characters; use the exact same value in Vercel. Do not commit it.
- Add the canonical production website origin to `CORS_ORIGINS` only if browser-to-API calls are ever enabled. Current integration is server-to-server.

Apply the additive migration:
`backend/migrations/20261205000000_web_platform_bridge.sql`

Do not modify or truncate existing user, vehicle, trip, telemetry, XP or reward rows. Back up Neon before applying the migration. Confirm the tables and columns exist before deploying API code.

### Website / Vercel

Set:
- `CREDISAFE_API_URL=https://credisafeandroid.onrender.com`
- `CREDISAFE_WEB_LINK_SECRET`: same high-entropy value as the Android API.
- Keep the existing Supabase URL and publishable key while Supabase Auth remains the transitional website identity provider.

Redeploy the website after setting the variables. The link flow fails closed if the API URL or shared secret is absent.

## User linking and migration

1. Sign in to the website using the existing Supabase account.
2. Open Account connection.
3. Enter the Android account email and password. If no Android account exists, provide a display name to explicitly create the canonical account.
4. The website server authenticates the Android account against `POST /v1/auth/session`.
5. The website server imports the authenticated user's Supabase profile and up to 20 saved vehicles through the signed link endpoint.
6. The Android API stores the unique mapping and upserts vehicles without deleting existing Android records.
7. The website reads the authoritative Android account snapshot through `GET /v1/web/me`.

A failed link does not delete or alter the source Supabase records. Existing links cannot silently move between Android accounts. Support-assisted unlink/relink must be an audited separate operation.

## Verification and rollout

- Run backend typecheck and unit tests.
- Apply migration in staging first and test duplicate/replayed link requests, cross-account link attempts and invalid HMACs.
- Confirm imported vehicle rows remain UNVERIFIED.
- Confirm /v1/web/me never returns non-VALIDATED trips or telemetry samples.
- Verify XP and reward-ledger totals before and after linking are byte-for-byte unchanged.
- Test browser token refresh and Supabase sign-out on a separate browser profile.
- Deploy website and Android API only after the staging checks pass.
- Do not disable Supabase Auth or delete Supabase data as part of this bridge release. That is a later, separately approved identity-provider migration after account reconciliation.

## Beta release discipline

The signed Android beta is built only by the protected GitHub Actions release workflow, using the existing beta signing secrets. It must verify package ID, version code, version name, APK signature, and equality of signing-certificate fingerprint with the previous beta. A debug APK is never presented as the downloadable beta.
