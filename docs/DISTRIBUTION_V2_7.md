# Distribution v2.7 — Beta 4.3

- Package: `com.credisafe.mobile`
- Version: `2.7.0-beta.4.3`
- Version code: `31`
- Minimum Android: Android 8.0 / API 26

Beta 4.3 contains the unified website account bridge on the API side. It does not change Android trip scoring or award rules. Existing Android users keep their user IDs, trips, XP and reward ledgers.

The signed APK/AAB release workflow runs backend typecheck/tests/audit, Android unit tests, the distribution preflight, package ID/version checks, signing-certificate continuity against published Beta 4.2, and SHA-256 generation before creating the prerelease.

Use the original beta signing certificate. Never uninstall or clear app storage during an update. Never distribute debug APKs as the beta.

## Deployment prerequisites

1. Back up Neon and apply the additive `20261205000000_web_platform_bridge.sql` migration after earlier migrations.
2. Set the same random 32+ character `CREDISAFE_WEB_LINK_SECRET` on Render and Vercel.
3. Set Vercel `CREDISAFE_API_URL` to the deployed Android API origin.
4. Deploy the API, then the website.
5. Complete the account-link, verified-history, cross-account isolation, replay protection, and device acceptance tests before general distribution.

Do not commit `.env`, `local.properties`, `signing.properties`, keystore files, or release binaries.
