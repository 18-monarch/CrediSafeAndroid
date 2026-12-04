# Validation and release status — CrediSafe v2.7.0-beta.4.3

## Automated gates in the release workflow

The Beta 4.3 workflow is configured to run:

- Backend strict TypeScript typecheck, unit tests and production dependency audit.
- Android unit tests and signed APK/AAB builds.
- Distribution verifier for required files, package settings, auth setup, web bridge routes, migration, and secret/config hygiene.
- APK package ID, version code and version name checks.
- APK signature validation and certificate SHA-256 equality against the published Beta 4.2 APK.
- SHA-256 checksums for APK/AAB and GitHub prerelease publication.

These checks are not recorded as passed until the GitHub Actions run completes successfully.

## Manual deployment gates

The code change does not apply a production Neon migration or set Render/Vercel secrets. Before using the account bridge:

1. Back up production Neon.
2. Apply `20261205000000_web_platform_bridge.sql` after previously applied migrations.
3. Configure the same high-entropy `CREDISAFE_WEB_LINK_SECRET` on Render and Vercel.
4. Configure Vercel `CREDISAFE_API_URL`.
5. Deploy API and website.
6. Test account link, wrong password, cross-account collision, duplicate/replayed proof, vehicle import idempotency, profile preservation, API outage behaviour, refresh rotation, and verified-trip display.
7. Install the signed Beta 4.3 over Beta 4.2 without uninstalling and complete the real-device acceptance matrix.

## Product maturity

This is an explicit account-link transition, not yet a full single-identity-provider cutover. Supabase Auth remains the website sign-in provider until email verification, password recovery, account reconciliation, and support workflows have been migrated. Android/Neon remains authoritative for validated journeys and the XP/reward ledger.

No insurance-certified risk claim or official vehicle-registration verification is implied.
