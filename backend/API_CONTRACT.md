# CrediSafe API Contract — v2.7

Base URL: `https://credisafeandroid.onrender.com/v1/`. All protected calls use `Authorization: Bearer <JWT>`.

## Health

`GET /health` returns API/database status and version `2.7.0`.

## Session

`POST /v1/auth/session`

- Guest: `{ "deviceId": "uuid" }`
- Register/secure account: `{ "deviceId": "uuid", "name": "...", "email": "...", "password": "8-72 chars" }`
- Login: `{ "deviceId": "uuid", "email": "...", "password": "..." }`

Invalid credentials return `401 invalid_credentials`. A legacy beta account that must be secured on its original device returns `409 password_setup_required`.

## Trips

- `POST /v1/trips` — idempotent create/update by client-generated `tripId`.
- `POST /v1/trips/{tripId}/events` — unique by trip, timestamp, and event type.
- `POST /v1/trips/{tripId}/telemetry` — compressed telemetry plus checksum metadata.
- `POST /v1/trips/{tripId}/complete` — transactional server finalization.
- `GET /v1/trips` and `GET /v1/trips/{tripId}` — authenticated owner-only reads.

Completion returns authoritative XP, reward points, safety score, eligibility, engine version, authoritativeDistanceM, and authoritativeDurationMs. Distance is reconstructed from persisted, timestamped GPS fixes; duration counts only evidence-covered intervals. The backend rejects impossible GPS jumps, timestamp mismatches and long evidence gaps. Client-supplied distanceM and durationMs are display-only and never affect eligibility or XP. Repeating completion returns the already-finalized values without duplicating ledgers.

locationTimestampMs is required on every GPS-bearing telemetry sample. It is the epoch timestamp of the Android fused GPS fix; timestampMs remains the sensor sample timestamp. An older telemetry schema receives 409 gps_fix_timestamp_required and must be upgraded to a build that records fused GPS-fix timestamps; the missing timestamps cannot be reconstructed for an existing trip.

## Shared vehicles

- GET /v1/vehicles returns only the authenticated Android account's canonical vehicle rows.
- POST /v1/vehicles creates or updates a vehicle using a client-generated UUID. Retrying the same ID is idempotent.
- Vehicle fields include registration number, make/model, type and primary state. Mobile and website additions are stored in the same Neon vehicles table.
- The app first fetches canonical IDs, uploads only local-only vehicles, then refreshes the complete server list. An existing server row wins over an older local copy.
- User-entered vehicle details remain UNVERIFIED; mobile clients cannot set official verification state.

## Telemetry transport limits

- The JSON API body limit is 10 MB, sized for the base64 representation of compressed telemetry.
- Compressed telemetry is limited to 7,000,000 bytes; decompressed JSON is limited to 50,000,000 bytes and 250,000 samples.
- Oversized transport and compressed uploads return a structured HTTP 413. Invalid hashes, timelines or compressed data return HTTP 422.
- The Android app retains the local trip and can retry after an HTTP 413; no cloud trip is finalized until the complete telemetry asset is stored.

## Trip finalization storage

Trip status and derived metrics are stored on trips. XP and reward points are stored only in xp_ledger and reward_ledger; the finalization transaction never writes duplicate XP/point columns on trips. Repeated completion reads authoritative totals from those ledgers and does not award them twice.

## Road context

`POST /v1/road/context` JSON fields (POST keeps precise coordinates out of normal URL logs):

```text
latitude, longitude                     required
previousLatitude, previousLongitude     required for confirmed segment matching
accuracyM, speedKmh, bearing             optional
```

The backend sends the GPS segment to Valhalla `trace_attributes` and returns normalized road class, name, OSM way identifier, snapped point, confidence, and speed-limit evidence where available.

Example source values are `VALHALLA_OSM`, `VALHALLA_OSM_SPEED_LIMIT`, and `NONE`. If no fresh trusted limit exists, Android applies no overspeed penalty.

## Live telemetry

- HTTP fallback: `POST /v1/live/trips/{tripId}/frames`
- WebSocket: `/v1/live/trips/{tripId}`
- Dashboard: `GET /v1/live/dashboard`

All require bearer authentication. Query-string tokens are not accepted.

Errors use `{ "error": { "code": "...", "message": "..." } }`.
