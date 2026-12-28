# CrediSafe iOS 1.0 — Backend platform provenance

## Status

This is an additive backend compatibility change. It does **not** enable iOS rewards and is not an App Store release approval.

## Trusted platform contract

- Mobile sign-in accepts an optional `platform` value: `ANDROID` or `IOS`.
- An omitted value means `ANDROID`, preserving existing Android apps and legacy guest flows.
- The API stores the selected platform on `auth_refresh_sessions.platform` and includes it in the signed access token.
- New Android sessions retain the `credisafe-android` JWT audience; new iOS sessions use `credisafe-mobile`.
- Verification accepts both audiences, preserving already-issued Android access tokens during migration.
- Refresh retains the platform recorded on the original session. It does not trust a platform value supplied to the refresh endpoint.
- Auth middleware checks the signed claim against the durable session row.
- Trip platform is derived from the authenticated session, never from `trip` JSON. The API stores it in `trips.source_platform`.
- A client cannot reuse a trip UUID under a different platform.
- New iOS vehicle records are marked `IOS`; Android continues to create `ANDROID` records. Existing vehicle attribution is not rewritten.

The platform is a server-recorded client declaration, not hardware attestation. Before granting iOS rewards, add and validate an Apple App Attest / DeviceCheck integrity strategy suitable for the threat model.

## Progression contract

`GET /v1/account/me` includes a `progression` object sourced from canonical account totals and validated-trip counts:

- `totalXp`
- `rewardPoints`
- `currentLevel`
- `verifiedTripCount`

This avoids deriving lifetime account totals from a paginated trip-history response. Existing response fields remain unchanged.

## iOS reward kill switch

iOS finalization remains disabled in the client and protected by the backend:

- An iOS `POST /v1/trips/:tripId/complete` returns `SERVER_PENDING`.
- It does not change trip status, XP totals, reward totals, or either ledger.
- iOS rejected-trip reverification is blocked until a calibrated iOS validation policy is explicitly released.
- Android completion continues through the existing Android ruleset and transaction path.

Do not remove these guards merely to make the iOS dashboard show rewards.

## Deployment sequence

1. Back up the production Neon project and verify a restore path.
2. Apply `backend/migrations/20261228000100_mobile_platform_provenance.sql` to a staging branch first.
3. Run backend typecheck, all unit tests, Android regression tests, and the distribution preflight.
4. Deploy this backend change only after the additive migration is applied to the target database.
5. Verify `/health`, Android sign-in/refresh, Android trip upload/finalization, vehicle upsert, account progression, and website account-link reads.
6. Sign in from iOS and verify the session row and signed token are marked `IOS`; never log or expose the token itself.
7. Upload an iOS QA journey and verify `trips.source_platform = 'IOS'`.
8. Call iOS completion in staging and verify it returns `SERVER_PENDING` with zero ledger writes.
9. Repeat Android Beta 4.11 install-over, authentication, trip sync, retry, and reward-ledger regression tests.
10. Do not activate iOS rewards until labelled physical-iPhone journeys, negative/spoofed cases, server-derived GPS metrics, motion-axis calibration, offline recovery, and duplicate-award tests pass.

## Rollback

The migration is additive. Rolling back the API deployment does not require dropping the new columns. Existing Android rows receive `ANDROID` by default. Never delete or rewrite existing accounts, sessions, journeys, telemetry, vehicles, or ledger rows as part of rollback.
