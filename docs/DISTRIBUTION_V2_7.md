# Distribution v2.7 — Beta 4.5

- Package: `com.credisafe.mobile`
- Version: `2.7.0-beta.4.5`
- Version code: `33`
- Minimum Android: Android 8.0 / API 26

Beta 4.4 contains the unified website account bridge on the API side. It records the fused GPS fix timestamp separately from the 10 Hz sensor clock. The backend derives route distance and evidence-covered duration from persisted GPS fixes; client-supplied distance and duration are not used for eligibility or XP. Existing Android users keep their user IDs, trips, XP and reward ledgers.

The signed APK/AAB release workflow runs backend typecheck/tests/audit, Android unit tests, the distribution preflight, package ID/version checks, signing-certificate continuity against published Beta 4.4, and SHA-256 generation before creating the prerelease.

Use the original beta signing certificate; Beta 4.5 is signed with the same certificate as Beta 4.4 so existing installs update in place. Never uninstall or clear app storage during an update. Never distribute debug APKs as the beta.

## Deployment prerequisites

1. Back up Neon and apply the additive `20261205000000_web_platform_bridge.sql` migration after earlier migrations.
2. Set the same random 32+ character `CREDISAFE_WEB_LINK_SECRET` on Render and Vercel.
3. Set Vercel `CREDISAFE_API_URL` to the deployed Android API origin.
4. Deploy the API, then the website.
5. Complete the account-link, account-status visibility, verified-history, cross-account isolation, replay protection, and device acceptance tests before general distribution.

Do not commit `.env`, `local.properties`, `signing.properties`, keystore files, or release binaries.


Beta 4.4 is required for the GPS-derived scoring contract. Older clients do not send locationTimestampMs; their pending journeys cannot earn verified XP under the new backend contract and must be re-recorded after updating. The new client persists GPS-fix time in its local SQLite database and sends it with each telemetry sample. The backend excludes long GPS gaps, rejects impossible jumps and writes the derived distance/duration back to Neon.


## Current release — Beta 4.8

- Version: `2.7.0-beta.4.8`
- Version code: `36`
- Package: `com.credisafe.mobile`
- Uploads GPS and sensor evidence as bounded, checksummed, resumable chunks.
- Reconciles Android vehicles against the same account-owned Neon rows used by the website.
- Adds map load-state/error feedback and manual retry for MapLibre style failures.
- Adds safe transaction-stage diagnostics for server trip-finalization errors.
- Same application ID and signing certificate as Beta 4.7; install over the prior release without clearing app data.

Beta 4.8 replaces the 4.7 installer after its signed release pipeline passes package metadata and certificate-continuity checks.


## Current release — Beta 4.9

- Version: `2.7.0-beta.4.9`
- Version code: `37`
- Package: `com.credisafe.mobile`
- Fixes reward-ledger conflict-target inference that caused PostgreSQL `42P10` and rolled-back trip finalization.
- GPS coverage is measured across GPS-bearing records rather than mixed-rate IMU samples.
- GPS segments spanning a fix gap are excluded from rewarded distance/time. Short gaps remain diagnostic when aggregate coverage is adequate; gaps over 60 seconds and low temporal coverage still block rewards.
- Server persists the final classification, verified telemetry quality and GPS integrity flags for diagnosis.
- Adds an authenticated recheck action for prior rejected journeys only when no XP or reward ledger has ever been issued.
- Same application ID and signing certificate as Beta 4.8; install over the prior release without clearing app data.


## Current release — Beta 4.10

- Version: `2.7.0-beta.4.10`
- Version code: `38`
- Package: `com.credisafe.mobile`
- Restores authenticated server-owned trip history after reinstall/login; SQLite remains the offline cache and recording buffer.
- Merges cloud rows in place, preserving local sensor/event children and unsynced local evidence.
- Separates local uploads from cloud-backed verification retries.
- Finalizes server-completed trips from stored telemetry assets; XP/reward ledgers remain server-authoritative and idempotent.
- Only offers recheck for eligible older GPS rulesets; current-ruleset rejected decisions remain final.
- Same application ID and signing certificate as Beta 4.9; install over the prior release without clearing app data.
