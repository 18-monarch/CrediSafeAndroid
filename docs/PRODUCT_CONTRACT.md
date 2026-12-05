# CrediSafe Shared Product Contract v2

This contract describes the current Android, API/Neon, website, and Admin Control Center boundaries.

## System of record

- Android + CrediSafe API + Neon are authoritative for validated driving journeys, confirmed safety decisions, XP, levels, streaks, and reward points.
- The website uses Supabase Auth for its transitional sign-in. A user must explicitly authenticate and consent to link one website identity to one Android identity. Email matching never merges accounts.
- After linking, the website reads validated trips and canonical progression through the Android API. A linked API failure fails closed; it never falls back to stale Supabase trip or XP data.
- Admin identity is separate from driver identity. MFA/AAL2 authenticates the administrator; Neon-backed role membership and audit records authorize and record actions.

## Android evidence and server-derived metrics

Android records GPS, accelerometer, gyroscope, orientation and mobility evidence locally, then uploads trip metadata, events and compressed telemetry.

Each telemetry sample contains:
- timestampMs: sensor sampling time.
- locationTimestampMs: the epoch timestamp of the fused GPS fix associated with the sample.
- latitude, longitude, GPS accuracy and reported GPS speed where available.
- accelerometer, gyroscope, linear acceleration and orientation values.

The backend requires the GPS-fix timestamp for each GPS-bearing sample. GPS_METRICS_RULESET_V1 independently reconstructs distance from sequential GPS fixes and derives evidence-covered duration from GPS-fix timestamps. It excludes GPS noise below its accuracy-based movement floor, ignores intervals across long gaps, and flags impossible jumps, inconsistent timestamps, incomplete sample coverage and mismatches with the recorded trip window.

Caller-supplied distance and duration are not used for eligibility or XP. The server writes its derived metrics back to the canonical trip and returns them to Android; the app replaces its provisional local values with the server result.

A checksum proves that uploaded bytes match the supplied digest. It does not prove that the phone physically recorded genuine sensor/GPS evidence. GPS spoofing, rooted/compromised devices, emulator abuse and replay remain separate integrity threats. The current score is a controlled pilot output, not a legally or insurance-certified driving assessment.

## Safety and XP authority

- Only a server-validated Android journey can issue confirmed XP or reward points.
- Backend SAFETY_RULESET_V2_PILOT corroborates safety events against persisted telemetry and signed per-event road-limit proofs.
- XP_RULESET_V1 calculates confirmed XP only after the server has reconstructed eligible distance/duration and evaluated persisted GPS/motion evidence.
- The backend enforces account-scoped ledgers and idempotent trip completion. Repeated completion cannot issue duplicate XP or reward ledger entries.
- Website browser GPS is a foreground route preview only. It cannot create validated trips, safety scores, XP or redeemable rewards.
- Unknown or untrusted road speed limits never create overspeed penalties.

## Product availability boundaries

Implemented in code: Android evidence capture, backend trip finalization, XP/reward ledgers, explicit account linking, read-only website verified progress and the Admin Control Plane.

Not yet integrated: public leaderboard, FASTag, real fuel cashback, external partner redemption, official vehicle registry verification, insurance integration or government certification. Marketing must not imply those services are connected.

## Reliability and privacy

- Every trip, event, sample, export, profile and vehicle must be scoped to the authenticated owner.
- Precise GPS and raw motion evidence must follow the trip consent and retention policy.
- No passwords, access tokens, refresh tokens or bridge secrets may be returned to browser JavaScript or written to logs.
- Interrupted or incomplete journeys do not earn XP.
- Backups, restore, health checks, alerting and end-to-end production acceptance are release gates, not documentation-only claims.

## Release gates

A release is not production-accepted until:
1. Backend typecheck, unit tests and security audit pass.
2. Android unit tests and debug build pass.
3. The app records and syncs GPS-fix timestamps on supported physical phones.
4. The server independently derives route distance and evidence-covered duration.
5. Invalid, incomplete, replayed and suspicious evidence fails closed.
6. A genuine Android journey creates exactly one validated Neon trip and one XP/reward ledger entry.
7. The website displays the same canonical trip and progression after explicit account linking.
8. Repeated sync/completion does not duplicate awards.
9. A real Owner MFA/AAL2 session performs a permitted Admin action and produces an audit entry.
10. Supabase migration history is safely reconciled; security changes are applied and verified against production.
11. Backups/restore, service health, failure recovery and monitoring are tested.
12. GPS and scoring decisions are calibrated against independently labelled journeys before broader rollout.
