# CrediSafe XP & Reward Policy V2

## Policy

- Every journey that passes the existing server-side evidence, eligibility, GPS-integrity, mobility and anti-gaming checks receives its full calculated XP.
- XP remains bounded per journey at 5–38 XP. The daily XP, weekly XP and five-awards-per-day issuance cutoffs are retired.
- Reward points are issued independently at one point per two XP, rounded down, and remain bounded at 19 points per verified journey.
- Sync time does not change the journey's XP or reward-point calculation. Duplicate completion requests remain idempotent through the server ledger.
- Rejected, suspicious, insufficient-evidence and otherwise ineligible journeys continue to receive zero confirmed XP and points.
- Monetary exposure should be controlled when partner offers and redemption are activated (offer inventory, campaign budgets and per-account redemption controls), rather than by silently discarding earned points during telemetry synchronization. CrediSafe's current Android Rewards screen does not yet expose live partner redemption offers.

## Existing-history reconciliation

The backend lazily reconciles previously validated trips whose original XP decision metadata records `DAILY_CAP_APPLIED` or `WEEKLY_CAP_APPLIED`.

- Reconciliation runs during the authenticated trip-list and trip-detail reads already used by installed clients.
- It re-evaluates only previously server-validated trips using their persisted server score, authoritative trip metrics and stored events.
- It writes compensating XP/reward ledger entries; the original ledger is preserved.
- A unique reconciliation ruleset key makes the operation idempotent.
- The user's totals, level, and trip rows are updated in the same database transaction.
- Rejected or suspicious journeys are never reopened by this process.

## Version

`XP_RULESET_V2` retains the existing per-trip XP formula and verification thresholds. Its behavioural change is removal of global daily/weekly XP issuance caps and the corresponding per-day award-count cutoff.
