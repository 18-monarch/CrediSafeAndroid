# Android Background Sync Recovery

## Reliability contract

CrediSafe records journey evidence locally first. The foreground recording service is independent of network availability. Completed eligible journeys are synchronized through one unique WorkManager chain, then verified and rewarded exclusively by the backend.

This recovery layer does not change trip IDs, telemetry chunking, XP rules, reward-point limits, or server idempotency.

## Scheduling behavior

- **App launch, resume and account-state refresh:** enqueue the unique sync work with KEEP. This coalesces routine lifecycle triggers and avoids redundant full-history downloads.
- **Newly completed eligible journey:** enqueue with APPEND_OR_REPLACE. If a sync is already active, this adds a follow-up pass so a trip created after the active worker loaded its pending list cannot be stranded.
- **Successful login or explicit Retry:** enqueue with REPLACE. A new authenticated session or a user-requested retry must not inherit a stale failed chain. Cancelling an in-flight attempt is safe because uploads reuse the same trip ID and telemetry chunk indexes/checksums.
- **Connectivity:** the canonical sync worker requires NetworkType.CONNECTED. WorkManager holds it until a network is available and uses exponential backoff for transient failures. The existing eight-attempt window remains bounded.
- **Recovery backstop:** an authenticated account gets one unique periodic recovery worker every six hours, subject to WorkManager scheduling and a connected-network constraint. It reads SQLite only; when it finds retryable journeys, it re-arms the canonical sync chain with KEEP. This restarts a terminal failed chain without cancelling a sync that is already active. It does not upload evidence or make its own backend calls.

## Local recovery eligibility

The backstop looks only for completed journeys owned by the currently signed-in account with one of these retryable sync states:

- Local upload: PENDING, FAILED, or SYNCING for an ELIGIBLE journey.
- Cloud verification: SERVER_PENDING or SERVER_RETRY.

If no retryable journey exists, the periodic worker exits without fetching cloud history. Authentication material must be present before it examines the local queue.

## Operational limits

WorkManager is best-effort background scheduling, not an exact timer. Android may defer periodic work because of Doze, battery restrictions, or system scheduling. The six-hour interval is a recovery backstop, not a six-hour service-level guarantee. Opening the app, completing a journey, logging in, and using Retry continue to enqueue work sooner.

A permanent authentication failure still requires the user to sign in. Unuploaded telemetry remains local; the recovery worker never fabricates a server validation or a reward.
