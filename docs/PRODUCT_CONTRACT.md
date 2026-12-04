# CrediSafe Shared Product Contract v1

This contract defines the boundary between the native Android telematics product and the web companion. Both clients use the same concepts and XP rules, but they do not currently share an identity provider or authoritative trip database.

## Source of truth

**Android + CrediSafe API + Neon is authoritative for real driving.**

The Android application records GPS, accelerometer, gyroscope, orientation and mobility evidence. It persists the journey locally, then uploads the trip, events and telemetry. The backend independently verifies the evidence and makes the final eligibility, safety and reward decision.

**The website is a companion and demonstration surface.**

The website can display public product information, manage a separate Supabase web profile, run deterministic scenarios, capture foreground-only browser GPS route previews and collect reviewable video observations. Browser GPS cannot reproduce Android sensor evidence or the server's full safety validation.

## Shared XP and levels

Both codebases use `XP_RULESET_V1` preview constants:

- Completion base: 8 XP.
- Maximum safety bonus: 22 XP, beginning at safety score 50.
- Exposure multiplier: 0.75×–1.25×, benchmark 20 minutes.
- Quality multiplier: 0.70×–1.00×.
- Preview result: 5–38 XP for an eligible example.
- Basic thresholds: 500 metres, 120 seconds, 35% GPS quality and 35% telemetry quality.

Levels are numeric and shared:

`XP required for Level L = round(100 × (L - 1)^1.5)`

The Android backend remains the only issuer of confirmed XP and reward points. It applies additional telemetry requirements and anti-gaming checks, including reconstructed GPS quality >=45%, telemetry quality >=60%, motion/orientation coverage >=60%, chronological persisted evidence and event corroboration.

## Authority rules

| Journey source | Can store history? | Confirmed safety score? | Account XP? | Reward points? |
|---|---|---|---|---|
| Android journey, pending server validation | Yes | Provisional only | No | No |
| Android journey, server VALIDATED | Yes | Server-authoritative | Yes | Yes, floor(XP / 2) |
| Android journey, server REJECTED | Yes | Server decision | No | No |
| Android recording interrupted | Yes, marked INTERRUPTED | No | No | No |
| Website simulation | Yes, marked preview/demo | Synthetic illustration only | No | No |
| Browser GPS preview | Yes, route metrics only | No verified score | No | No |

A preview is never allowed to update lifetime XP, reward balance, streak, level, leaderboard rank or voucher claims.

## Android trip lifecycle

```text
RECORDING (local)
  → COMPLETED + PENDING
  → SYNCING / telemetry upload
  → server evidence validation
  → VALIDATED or REJECTED
  → persist authoritative decision + SYNCED state
```

If the Android service is destroyed before normal completion, the local row becomes `INTERRUPTED`, receives no XP or points, and is never sent as an eligible journey.

Retries must be idempotent. A partial upload batch remains retryable. A trip must not be labelled locally synchronized until its authoritative server decision has been saved.

## Identity and data boundaries

- Android uses its custom API authentication and Neon user IDs.
- Website uses Supabase Auth and Supabase profile IDs.
- These IDs are not interchangeable.
- Numeric XP formulas can be the same while user histories remain separate.
- Do not merge accounts based on email text alone.
- A unified account requires explicit account linking, verified ownership, a shared user mapping and a single server-authoritative XP/reward ledger.

Until that integration is implemented, the website must not claim to show Android lifetime XP, reward points, streaks or leaderboard positions. Web voucher redemption remains disabled.

## Reliability and privacy

- Every local Android trip, event, sample, statistic and export must be scoped to the signed-in user.
- Precise GPS and raw sensor data must only be shared according to the trip-consent and retention policy.
- Unknown road limits must remain unknown; they must not create penalties.
- Video observations remain review evidence until calibrated and independently validated.
- Scores are pilot estimates, not certified insurance, legal or crash-risk assessments.

## Release gates

A release is not considered production-ready until:
1. Android unit, backend unit and type checks pass.
2. Android debug build succeeds.
3. User isolation and process-death recovery tests pass.
4. XP/reward ledger idempotency and reconciliation tests pass.
5. Web SQL migrations are applied to a reviewed Supabase project.
6. Android is tested on physical phones across supported vendors.
7. GPS, sensor and mobility decisions are validated against independently labelled real-world journeys.
